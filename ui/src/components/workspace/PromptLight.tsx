// Light shaders adapted from David Haz, React Bits Prompt Bar (2026).
// https://github.com/DavidHDev/react-bits/tree/main/src/content/Micro/PromptBar
// See ReactBits-LICENSE.md. Keep the notice in the packaged application too.
import { useEffect, useRef, useState } from 'react';
import notice from './ReactBits-LICENSE.md?raw';

const VERTEX = `#version 300 es
out vec2 uv;
void main(){
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv;
uniform float time;
uniform float power;
uniform vec3 accent;
out vec4 fragColor;

float grain(vec2 p) {
  return fract(52.982 * fract(dot(p, vec2(0.06711,0.00584))));
}

void main(){
  float t = time * 0.75;
  float x = uv.x;
  float y = uv.y;
  float edge = pow(abs(x * 2.0 - 1.0), 3.0);
  float z = y / (0.27 + edge * 0.5 + power * 0.10);
  float flute = fract(uv.x * 64.0 + y * (2.9 * x - 1.45)) - 0.5;
  float lens = flute / sqrt(0.35 - flute * flute);
  float a = x * 7.0 + 1.25 * sin(x * 3.2 + t) + 0.15 * lens;
  float v = z * 2.3 - a - 0.95 * sin(1.7 * a - t - z) + sin(t) * 2.2;
  float f = 0.5 + 0.5 * cos(v * 2.0);
  float shine = pow(f, 7.0) * (0.4 + 0.3 * cos(a + 1.6 * t));
  float light = 0.23 + f * 0.72 + shine + 0.085 * lens;
  light *= exp(-z * 1.72) * (1.4 + power * 0.84);
  float bloom = smoothstep(0.64, 2.1, light);
  vec3 c = mix(accent * vec3(0.58,0.32,0.9), accent, smoothstep(0.0,0.6,light));
  c = mix(c, vec3(1.0,0.68,0.4), bloom);
  float alpha = (1.0 - exp(-light * 1.35)) * (1.0 - smoothstep(0.18, 0.79, y));
  alpha *= 1.0 - 0.56 * smoothstep(0.055, 0.25, y);
  alpha += (grain(gl_FragCoord.xy)-0.5) * 0.12 * smoothstep(0.0,0.18,alpha);
  fragColor = vec4(c, clamp(alpha,0.0,1.0));
}`;

export function PromptLight({ high, draft }: { high: boolean; draft: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const boost = useRef(0);
  const [mounted, setMounted] = useState(high);
  useEffect(() => {
    if (high) { setMounted(true); return; }
    const timeout = setTimeout(() => setMounted(false), 340);
    return () => clearTimeout(timeout);
  }, [high]);
  useEffect(() => {
    if (high && draft) boost.current = Math.min(1, boost.current + .22);
  }, [draft, high]);

  useEffect(() => {
    const el = canvas.current;
    if (!mounted || !el) return;
    const gl = el.getContext('webgl2', { premultipliedAlpha: false, antialias: false, depth: false });
    if (!gl) return; // The CSS gradient remains available in software-only WebViews.
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let raf = 0, prev = 0, energy = 0, phase = 0;
    let program: WebGLProgram | null = null;
    let clock: WebGLUniformLocation | null = null;
    let power: WebGLUniformLocation | null = null;
    let onscreen = false;
    const draw = (now: number) => {
      const dt = prev ? Math.min(.05, (now - prev) / 1000) : 0;
      prev = now;
      boost.current *= Math.exp(-3.2 * dt);
      energy += (boost.current - energy) * (1 - Math.exp(-12 * dt));
      phase += dt * (.52 + energy * .82);
      gl.uniform1f(clock, phase);
      gl.uniform1f(power, motion.matches ? 0 : energy);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!motion.matches) raf = requestAnimationFrame(draw);
    };
    const sync = () => {
      cancelAnimationFrame(raf);
      prev = 0;
      if (program && onscreen && !document.hidden) draw(performance.now());
    };
    const init = () => {
      const next = gl.createProgram();
      if (!next) return;
      for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
        const shader = gl.createShader(type);
        if (!shader) { gl.deleteProgram(next); return; }
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(next, shader);
        gl.deleteShader(shader);
      }
      gl.linkProgram(next);
      if (!gl.getProgramParameter(next, gl.LINK_STATUS)) { gl.deleteProgram(next); return; }
      program = next;
      gl.useProgram(next);
      clock = gl.getUniformLocation(next, 'time');
      power = gl.getUniformLocation(next, 'power');
      gl.uniform3f(gl.getUniformLocation(next, 'accent'), 1, .39, .07);
      boost.current = 1;
      sync();
    };
    const lost = (event: Event) => { event.preventDefault(); program = null; sync(); };
    const observer = new IntersectionObserver(([entry]) => { onscreen = entry.isIntersecting; sync(); });
    observer.observe(el);
    el.addEventListener('webglcontextlost', lost);
    el.addEventListener('webglcontextrestored', init);
    motion.addEventListener('change', sync);
    document.addEventListener('visibilitychange', sync);
    init();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(raf);
      el.removeEventListener('webglcontextlost', lost);
      el.removeEventListener('webglcontextrestored', init);
      motion.removeEventListener('change', sync);
      document.removeEventListener('visibilitychange', sync);
      gl.useProgram(null);
      gl.deleteProgram(program);
    };
  }, [mounted]);

  return <div className="kc-light" data-on={high} aria-hidden="true">
    {mounted && <canvas ref={canvas} width={960} height={160}>{notice}</canvas>}
  </div>;
}
