// Adapted from React Bits (https://reactbits.dev), Copyright (c) 2026 David Haz, MIT + Commons Clause. See THIRD_PARTY_NOTICES.md.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useReducedMotion } from "../../lib/reduced-motion.ts";
import "./bits.css";

type Tone = "hero" | "closing" | "edge";
type Lab = [number, number, number];
type Look = { angle: number; speed: number; flow: number; accent: number; grain: number; seed: number };

/** accent is how far the middle stop leans from --band toward --signal. Lightness moves half as far, so text contrast holds. */
const LOOKS: Record<Tone, Look> = {
  hero: { angle: 55, speed: 0.6, flow: 0.8, accent: 0.16, grain: 0.04, seed: 0 },
  closing: { angle: 125, speed: 0.6, flow: 0.8, accent: 0.2, grain: 0.04, seed: 7 },
  edge: { angle: 90, speed: 0.35, flow: 0.5, accent: 0.1, grain: 0.025, seed: 3 },
};

const FALLBACK = { canvas: "#FFFFFF", band: "#F5F6F9", signal: "#C8125E" };
const MAX_DPR = 1.5;

const VERTEX = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FIELD = `#version 300 es
precision highp float;
uniform float uAspect;
uniform float uTime;
uniform vec3 uRamp[5];
uniform vec2 uDir;
uniform float uExtent;
uniform float uFlow;
in vec2 vUv;
out vec4 outColor;

vec2 hash2(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.103, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy) * 2.0 - 1.0;
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(hash2(i), f);
  float b = dot(hash2(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0));
  float c = dot(hash2(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0));
  float d = dot(hash2(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0));
  return 0.5 + 0.5 * mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

vec2 drift(vec2 p, float t) {
  vec2 w1 = vec2(
    noise(p * 0.85 + vec2(t * 0.11, t * 0.07)),
    noise(p * 0.85 + vec2(4.1, 1.7) - vec2(t * 0.08, t * 0.12))
  );
  vec2 w2 = vec2(
    noise(p * 1.55 + w1 * 1.8 + vec2(1.3, 7.1) + t * 0.05),
    noise(p * 1.55 + w1 * 1.8 + vec2(6.4, 2.2) - t * 0.06)
  );
  return (w1 - 0.5) * 1.1 + (w2 - 0.5) * 0.55;
}

vec3 labToRgb(vec3 lab) {
  float l = lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z;
  float m = lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z;
  float s = lab.x - 0.0894841775 * lab.y - 1.2914855480 * lab.z;
  l = l * l * l;
  m = m * m * m;
  s = s * s * s;
  return vec3(
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  );
}

vec3 encode(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

void main() {
  vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
  vec2 q = p + vec2(-uDir.y, uDir.x) * uTime * 0.45;
  vec2 w = p + drift(q, uTime) * uFlow;
  float scaled = clamp(dot(w, uDir) / uExtent + 0.5, 0.0, 1.0) * 4.0;
  int index = int(min(floor(scaled), 3.0));
  float shaped = smoothstep(0.0, 1.0, scaled - float(index));
  vec3 from = uRamp[0];
  vec3 to = uRamp[1];
  for (int i = 0; i < 4; i++) {
    if (i == index) {
      from = uRamp[i];
      to = uRamp[i + 1];
    }
  }
  outColor = vec4(encode(labToRgb(mix(from, to, shaped))), 1.0);
}`;

const COMPOSITE = `#version 300 es
precision highp float;
uniform sampler2D uField;
uniform float uGrain;
uniform float uGrainSize;
in vec2 vUv;
out vec4 outColor;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float clump(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

void main() {
  vec3 color = texture(uField, vUv).rgb;
  vec2 pixel = gl_FragCoord.xy;
  float fine = hash(pixel) + hash(pixel + 7.13) - 1.0;
  float coarse = (clump(pixel / max(uGrainSize, 1.0)) - 0.5) * 2.0;
  float grain = mix(fine, coarse, clamp(uGrainSize - 1.0, 0.0, 1.0) * 0.8);
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  color += grain * uGrain * (0.45 + 2.2 * luma * (1.0 - luma));
  outColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}`;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

const toLinear = (value: number): number => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);

function toLab([r, g, b]: Lab): Lab {
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function hexToRgb(hex: string): Lab {
  const value = Number.parseInt(hex.slice(1), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

/** Any CSS colour to sRGB, by painting one pixel. Without a 2D context, only the hex fallback can be read. */
function toRgb(probe: CanvasRenderingContext2D | null, value: string, fallback: string): Lab {
  if (!probe) return hexToRgb(fallback);
  probe.fillStyle = fallback;
  probe.fillStyle = value;
  probe.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = probe.getImageData(0, 0, 1, 1).data;
  return [r / 255, g / 255, b / 255];
}

function readRamp(probe: CanvasRenderingContext2D | null, accent: number): Float32Array {
  const style = getComputedStyle(document.documentElement);
  const read = (name: keyof typeof FALLBACK): Lab =>
    toLab(toRgb(probe, style.getPropertyValue(`--${name}`).trim() || FALLBACK[name], FALLBACK[name]));
  const canvas = read("canvas");
  const band = read("band");
  const signal = read("signal");
  const tint: Lab = [
    band[0] + (signal[0] - band[0]) * accent * 0.5,
    band[1] + (signal[1] - band[1]) * accent,
    band[2] + (signal[2] - band[2]) * accent,
  ];
  return new Float32Array([...canvas, ...band, ...tint, ...band, ...canvas]);
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  return null;
}

function link(gl: WebGL2RenderingContext, fragmentSource: string): WebGLProgram | null {
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  if (!vertex || !fragment) {
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    gl.deleteProgram(program);
    return null;
  }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  gl.deleteProgram(program);
  return null;
}

/**
 * Starts rendering into the canvas and returns the teardown, or null when WebGL2 is unavailable.
 * The noise field renders at half resolution into a texture; the grain pass runs at full resolution.
 */
function start(canvas: HTMLCanvasElement, look: Look, still: boolean, onLost: () => void): (() => void) | null {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "low-power" });
  if (!gl) return null;
  const field = link(gl, FIELD);
  const composite = link(gl, COMPOSITE);
  if (!field || !composite) {
    gl.deleteProgram(field);
    gl.deleteProgram(composite);
    return null;
  }
  const at = (program: WebGLProgram, name: string): WebGLUniformLocation | null => gl.getUniformLocation(program, name);
  const fu = {
    aspect: at(field, "uAspect"),
    time: at(field, "uTime"),
    ramp: at(field, "uRamp"),
    dir: at(field, "uDir"),
    extent: at(field, "uExtent"),
    flow: at(field, "uFlow"),
  };
  const cu = { field: at(composite, "uField"), grain: at(composite, "uGrain"), grainSize: at(composite, "uGrainSize") };

  const vao = gl.createVertexArray();
  const target = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, target);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const buffer = gl.createFramebuffer();
  const fieldSize = { width: 0, height: 0 };

  const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  let ramp = readRamp(probe, look.accent);
  const radians = (look.angle * Math.PI) / 180;
  const dir = [Math.sin(radians), Math.cos(radians)] as const;
  const view = { width: 1, height: 1, ratio: 1 };
  let time = look.seed;
  let raf = 0;
  let last = 0;
  let visible = true;
  let stopped = false;

  const draw = (): void => {
    const aspect = view.width / view.height;
    gl.bindVertexArray(vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.viewport(0, 0, fieldSize.width, fieldSize.height);
    gl.useProgram(field);
    gl.uniform1f(fu.aspect, aspect);
    gl.uniform1f(fu.time, time);
    gl.uniform3fv(fu.ramp, ramp);
    gl.uniform2f(fu.dir, dir[0], dir[1]);
    gl.uniform1f(fu.extent, aspect * Math.abs(dir[0]) + Math.abs(dir[1]));
    gl.uniform1f(fu.flow, look.flow);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(composite);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, target);
    gl.uniform1i(cu.field, 0);
    gl.uniform1f(cu.grain, look.grain);
    gl.uniform1f(cu.grainSize, 1.2 * view.ratio);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const frame = (now: number): void => {
    raf = 0;
    if (!visible || document.hidden) {
      last = 0;
      return;
    }
    const dt = last ? clamp((now - last) / 1000, 0.001, 0.05) : 1 / 60;
    last = now;
    time += dt * look.speed * 0.16;
    draw();
    raf = requestAnimationFrame(frame);
  };

  const wake = (): void => {
    if (still || stopped || raf || !visible || document.hidden) return;
    raf = requestAnimationFrame(frame);
  };

  const resize = (): void => {
    view.width = Math.max(1, canvas.clientWidth);
    view.height = Math.max(1, canvas.clientHeight);
    view.ratio = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    canvas.width = Math.max(1, Math.round(view.width * view.ratio));
    canvas.height = Math.max(1, Math.round(view.height * view.ratio));
    const width = Math.max(1, Math.round(canvas.width / 2));
    const height = Math.max(1, Math.round(canvas.height / 2));
    if (width !== fieldSize.width || height !== fieldSize.height) {
      fieldSize.width = width;
      fieldSize.height = height;
      gl.bindTexture(gl.TEXTURE_2D, target);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    draw();
  };

  const onVisibility = (): void => {
    last = 0;
    wake();
  };

  const resizeObserver = new ResizeObserver(resize);
  const intersection = new IntersectionObserver((entries) => {
    visible = entries.some((entry) => entry.isIntersecting);
    if (!visible) return;
    last = 0;
    wake();
  });
  const theme = new MutationObserver(() => {
    ramp = readRamp(probe, look.accent);
    draw();
  });

  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(raf);
    resizeObserver.disconnect();
    intersection.disconnect();
    theme.disconnect();
    document.removeEventListener("visibilitychange", onVisibility);
    canvas.removeEventListener("webglcontextlost", onContextLost);
    gl.deleteTexture(target);
    gl.deleteFramebuffer(buffer);
    gl.deleteVertexArray(vao);
    gl.deleteProgram(field);
    gl.deleteProgram(composite);
    // A remount (StrictMode, tone change) reuses this canvas; losing its context then would leave nothing to draw with.
    if (!canvas.isConnected) gl.getExtension("WEBGL_lose_context")?.loseContext();
  };

  function onContextLost(): void {
    stop();
    onLost();
  }

  resize();
  resizeObserver.observe(canvas);
  intersection.observe(canvas);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  document.addEventListener("visibilitychange", onVisibility);
  canvas.addEventListener("webglcontextlost", onContextLost);
  wake();
  return stop;
}

/**
 * A slow, grainy rhodamine-on-neutral gradient that fills its positioned parent.
 * WebGL starts only once the canvas nears the viewport, so it never competes with first paint.
 * Without WebGL2 it renders nothing and the parent's own background shows.
 */
/** Runs `task` once the page has loaded and the main thread is idle, so the shader never competes with first paint. */
function whenSettled(task: () => void): () => void {
  let idle = 0;
  let timer = 0;
  const schedule = (): void => {
    if (typeof requestIdleCallback === "function") idle = requestIdleCallback(task, { timeout: 2000 });
    else timer = window.setTimeout(task, 200);
  };
  if (document.readyState === "complete") schedule();
  else window.addEventListener("load", schedule, { once: true });
  return () => {
    window.removeEventListener("load", schedule);
    if (idle) cancelIdleCallback(idle);
    window.clearTimeout(timer);
  };
}

export function Grainient({ className, tone }: { className?: string; tone: Tone }): ReactNode {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();
  const [supported, setSupported] = useState(true);
  const [live, setLive] = useState(false);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let stop: (() => void) | null = null;
    const gate = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        gate.disconnect();
        stop = start(canvas, LOOKS[tone], reduced, () => setSupported(false));
        if (stop) setLive(true);
        else setSupported(false);
      },
      { rootMargin: "200px 0px" },
    );
    const cancel = whenSettled(() => gate.observe(canvas));
    return () => {
      cancel();
      gate.disconnect();
      stop?.();
    };
  }, [tone, reduced]);

  if (!supported) return null;
  const classes = ["grainient", className, live ? "is-live" : null].filter(Boolean).join(" ");
  return <canvas ref={ref} className={classes} aria-hidden="true" />;
}
