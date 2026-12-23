import { h } from './dom.js';
import { moveRect, resizeRect } from '../shared/geometry.js';

/** Draggable, resizable selection over a picture. Works in 0..1 units of its host element. */
export class CropBox {
  constructor(host, { onInput = () => {}, onCommit = () => {}, create = false } = {}) {
    Object.assign(this, { host, onInput, onCommit });
    this.rect = null;
    this.ratio = null;
    this.size = { w: 1, h: 1 };
    this.label = h('span.crop-size');
    this.box = h('div.crop', { tabIndex: 0, 'aria-label': 'Crop area. Arrow keys move it.' }, this.label,
      ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'].map((d) => h(`i.grip.${d}`, { 'data-grip': d })));
    this.root = h('div.crop-layer', {}, this.box);
    host.append(this.root);
    this.root.onpointerdown = (e) => {
      if (e.button !== 0) return;
      const grip = e.target.dataset?.grip;
      if (grip) this.drag(e, (x, y, from) => resizeRect(from, grip, x, y, this.n));
      else if (this.box.contains(e.target)) {
        const [sx, sy] = this.point(e);
        this.drag(e, (x, y, from) => moveRect(from, x - sx, y - sy));
      } else if (create) {
        const [sx, sy] = this.point(e);
        this.drag(e, (x, y) => {
          const px = 1 / Math.max(this.size.w, this.size.h);
          const corner = (y < sy ? 'n' : 's') + (x < sx ? 'w' : 'e');
          return resizeRect({ x: sx, y: sy, w: 0, h: 0 }, corner, x, y, this.n, px);
        });
      }
    };
    this.box.onkeydown = (e) => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!d) return;
      e.preventDefault();
      e.stopPropagation();
      const k = e.shiftKey ? 10 : 1;
      this.apply(moveRect(this.rect, (d[0] * k) / this.size.w, (d[1] * k) / this.size.h));
      this.onCommit(this.rect);
    };
    this.draw();
  }
  get n() { return this.ratio ? (this.ratio * this.size.h) / this.size.w : null; }
  point(e) {
    const b = this.host.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), Math.min(1, Math.max(0, (e.clientY - b.top) / b.height))];
  }
  drag(e, next) {
    e.preventDefault();
    this.box.focus({ preventScroll: true });
    const from = this.rect;
    let moved = false;
    this.root.setPointerCapture(e.pointerId);
    this.root.onpointermove = (m) => { moved = true; this.apply(next(...this.point(m), from)); };
    this.root.onpointerup = this.root.onpointercancel = () => {
      this.root.onpointermove = this.root.onpointerup = this.root.onpointercancel = null;
      this.box.focus({ preventScroll: true }); // a box drawn just now could not take focus earlier
      if (moved) this.onCommit(this.rect);
    };
  }
  apply(rect) { this.rect = rect; this.draw(); this.onInput(rect); }
  set({ rect = this.rect, ratio = this.ratio, w = this.size.w, h: hh = this.size.h }) {
    this.rect = rect;
    this.ratio = ratio;
    this.size = { w, h: hh };
    this.draw();
  }
  draw() {
    this.box.hidden = !this.rect;
    if (!this.rect) return;
    const { x, y, w, h: hh } = this.rect;
    Object.assign(this.box.style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${hh * 100}%` });
    this.label.textContent = `${Math.round(w * this.size.w)} × ${Math.round(hh * this.size.h)}`;
  }
}
