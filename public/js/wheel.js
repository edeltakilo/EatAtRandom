// The prize wheel: evenly spaced slices, a fixed pointer at 12 o'clock, a long ease-out spin.
import { PALETTE } from './ui.js';

const TAU = Math.PI * 2;
const POINTER_ANGLE = -Math.PI / 2; // 12 o'clock on screen

export function sliceColor(i, n) {
  const L = PALETTE.length;
  // Avoid the last slice matching the first when wrapping around.
  if (n > 1 && i === n - 1 && i % L === 0) return PALETTE[2 % L];
  return PALETTE[i % L];
}

function textColorFor(hex) {
  const [r, g, b] = [1, 3, 5].map((o) => parseInt(hex.slice(o, o + 2), 16) / 255);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.55 ? '#2b1d16' : '#ffffff';
}

const easeOut = (t) => 1 - Math.pow(1 - t, 4.2);

export class Wheel {
  constructor(canvas, { onTick } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.items = [];
    this.rotation = 0;
    this.spinning = false;
    this.winner = -1;
    this.onTick = onTick;
    this.idle = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this._lastIndex = -1;
    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(canvas);
    this.resize();
    this._loop = this._loop.bind(this);
    this._lastFrame = performance.now();
    this._raf = requestAnimationFrame(this._loop);
  }

  destroy() {
    cancelAnimationFrame(this._raf);
    this._ro.disconnect();
  }

  setItems(items) {
    this.items = items;
    this.winner = -1;
    if (!this.spinning) this.idle = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.draw();
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const size = this.canvas.clientWidth || 400;
    this.canvas.width = Math.round(size * dpr);
    this.canvas.height = Math.round(size * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.size = size;
    this.draw();
  }

  /** Index of the slice currently under the pointer. */
  indexAtPointer() {
    const n = this.items.length;
    if (!n) return -1;
    const seg = TAU / n;
    const a = (((POINTER_ANGLE - this.rotation) % TAU) + TAU) % TAU;
    return Math.floor(a / seg) % n;
  }

  /** Spin and land on slice `index`. Resolves when the wheel stops. */
  spinTo(index, { duration = 7500, turns } = {}) {
    const n = this.items.length;
    const seg = TAU / n;
    this.idle = false;
    this.winner = -1;
    this.spinning = true;
    // Land somewhere inside the slice (not dead centre) so it feels natural.
    const jitter = (Math.random() - 0.5) * seg * 0.7;
    const target = POINTER_ANGLE - (index + 0.5) * seg + jitter;
    const start = this.rotation;
    const extra = TAU * (turns ?? 6 + Math.floor(Math.random() * 3));
    let delta = (((target - start) % TAU) + TAU) % TAU;
    delta += extra;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) duration = 1200;

    return new Promise((resolve) => {
      const t0 = performance.now();
      this._spin = { t0, duration, start, delta, resolve, index };
    });
  }

  _loop(now) {
    const dt = Math.min(now - this._lastFrame, 50);
    this._lastFrame = now;
    if (this._spin) {
      const { t0, duration, start, delta, resolve, index } = this._spin;
      const t = Math.min((now - t0) / duration, 1);
      this.rotation = start + delta * easeOut(t);
      const at = this.indexAtPointer();
      if (at !== this._lastIndex) {
        this._lastIndex = at;
        this.onTick?.(at);
      }
      if (t >= 1) {
        this._spin = null;
        this.spinning = false;
        this.winner = index;
        this.rotation %= TAU;
        resolve(index);
      }
      this.draw();
    } else if (this.idle && this.items.length) {
      this.rotation = (this.rotation + dt * 0.00012) % TAU;
      this._lastIndex = this.indexAtPointer();
      this.draw();
    }
    this._raf = requestAnimationFrame(this._loop);
  }

  draw() {
    const { ctx, size } = this;
    if (!size) return;
    const c = size / 2;
    const R = c - 10;
    ctx.clearRect(0, 0, size, size);

    // Outer rim with studs.
    ctx.save();
    ctx.beginPath();
    ctx.arc(c, c, R + 6, 0, TAU);
    ctx.fillStyle = '#2b1d16';
    ctx.shadowColor = 'rgba(43,29,22,.35)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    ctx.fill();
    ctx.restore();

    const n = this.items.length;
    if (!n) {
      ctx.beginPath();
      ctx.arc(c, c, R - 4, 0, TAU);
      ctx.fillStyle = '#fff8ee';
      ctx.fill();
      ctx.setLineDash([8, 8]);
      ctx.strokeStyle = '#d8c6b0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(c, c, R * 0.72, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      return;
    }

    const seg = TAU / n;
    for (let i = 0; i < n; i++) {
      const a0 = this.rotation + i * seg;
      const a1 = a0 + seg;
      const color = this.items[i].color || sliceColor(i, n);
      ctx.beginPath();
      ctx.moveTo(c, c);
      ctx.arc(c, c, R - 2, a0, a1);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      if (this.winner >= 0 && i !== this.winner) {
        ctx.fillStyle = 'rgba(255,248,238,.55)';
        ctx.fill();
      }
      ctx.strokeStyle = 'rgba(43,29,22,.85)';
      ctx.lineWidth = n > 24 ? 1 : 2;
      ctx.stroke();

      // Label, reading outward-in along the slice's centre line.
      const mid = a0 + seg / 2;
      ctx.save();
      ctx.translate(c, c);
      ctx.rotate(mid);
      const arc = seg * R * 0.62;
      const fontSize = Math.max(10, Math.min(R * 0.085, arc * 0.62, 26));
      ctx.font = `700 ${fontSize}px ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = textColorFor(color);
      if (this.winner >= 0 && i !== this.winner) ctx.globalAlpha = 0.6;
      ctx.fillText(fit(ctx, this.items[i].name, R * 0.62), R - 18, 1);
      ctx.restore();
    }

    // Rim studs.
    const studs = Math.max(12, Math.min(n * 2, 36));
    for (let i = 0; i < studs; i++) {
      const a = this.rotation + (i / studs) * TAU;
      ctx.beginPath();
      ctx.arc(c + Math.cos(a) * (R + 2), c + Math.sin(a) * (R + 2), Math.max(2, R * 0.012), 0, TAU);
      ctx.fillStyle = '#f4b63f';
      ctx.fill();
    }

    if (this.winner >= 0) {
      const a0 = this.rotation + this.winner * seg;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(c, c);
      ctx.arc(c, c, R - 2, a0, a0 + seg);
      ctx.closePath();
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#fff8ee';
      ctx.shadowColor = 'rgba(244,182,63,.9)';
      ctx.shadowBlur = 20;
      ctx.stroke();
      ctx.restore();
    }
    this._drawHub(c, R);
  }

  _drawHub(c, R) {
    const { ctx } = this;
    const r = R * 0.14;
    ctx.beginPath();
    ctx.arc(c, c, r, 0, TAU);
    ctx.fillStyle = '#2b1d16';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(c, c, r * 0.72, 0, TAU);
    ctx.fillStyle = '#fff8ee';
    ctx.fill();
    ctx.font = `${r * 0.9}px serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('🍽️', c, c + r * 0.05);
  }
}

function fit(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(text.slice(0, mid) + '…').width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, Math.max(1, lo)).trimEnd() + '…';
}

// ------------------------------------------------------------ sound
let audioCtx;
export function tickSound() {
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    const t = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1500, t);
    osc.frequency.exponentialRampToValueAtTime(600, t + 0.03);
    gain.gain.setValueAtTime(0.08, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + 0.06);
  } catch {
    /* audio unavailable */
  }
}
export function winSound() {
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    const t = audioCtx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = f;
      gain.gain.setValueAtTime(0.0001, t + i * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.12, t + i * 0.09 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.09 + 0.4);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t + i * 0.09);
      osc.stop(t + i * 0.09 + 0.45);
    });
  } catch {
    /* audio unavailable */
  }
}

// --------------------------------------------------------- confetti
export function confetti() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const canvas = document.getElementById('confetti');
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const pieces = Array.from({ length: 160 }, () => ({
    x: innerWidth / 2 + (Math.random() - 0.5) * 200,
    y: innerHeight * 0.4,
    vx: (Math.random() - 0.5) * 14,
    vy: -Math.random() * 14 - 4,
    w: 6 + Math.random() * 6,
    h: 8 + Math.random() * 8,
    r: Math.random() * TAU,
    vr: (Math.random() - 0.5) * 0.3,
    color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
  }));
  const t0 = performance.now();
  (function frame(now) {
    const elapsed = now - t0;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of pieces) {
      p.vy += 0.35;
      p.vx *= 0.99;
      p.x += p.vx;
      p.y += p.vy;
      p.r += p.vr;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - elapsed / 3200);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.r);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    if (elapsed < 3200) requestAnimationFrame(frame);
    else ctx.clearRect(0, 0, innerWidth, innerHeight);
  })(t0);
}
