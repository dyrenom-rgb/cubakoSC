import { h } from './dom.js';

const FLOOR = -60, FALL = 26, HOLD = 1500; // dB shown at the bottom, dB per second, ms the peak line stays
const dB = (v) => (v > 0 ? 20 * Math.log10(v) : -Infinity);
const share = (level) => Math.min(1, Math.max(0, 1 - level / FLOOR));
const show = (level) => (level < FLOOR ? '\u2212\u221e' : `${level > 0 ? '+' : level < 0 ? '\u2212' : ''}${Math.abs(level).toFixed(1)}`);

/** How loud the timeline is: a bar for left and right in decibels, and the loudest moment as a number. */
export function meter() {
  const sides = ['Left', 'Right'].map((name) => {
    const bar = h('i.fill'), line = h('i.peak'), el = h('div.level', { role: 'meter', 'aria-label': `${name} loudness in decibels`, 'aria-valuemin': FLOOR, 'aria-valuemax': 0 }, bar, line);
    return { el, bar, line, level: -Infinity, peak: -Infinity, since: 0 };
  });
  let top = -Infinity, last = performance.now();
  // After a click with the mouse, Space should play again rather than press this.
  const number = h('button.loudest', { onclick: (e) => { reset(); if (e.detail) number.blur(); } });
  const reset = () => { top = -Infinity; write(); };
  const write = () => {
    number.textContent = show(top);
    number.classList.toggle('over', top > 0);
    number.title = `Loudest moment, in decibels.${top > 0 ? ' Above 0 the export is held back to avoid distortion; lower a volume.' : ''} Click to reset.`;
    number.setAttribute('aria-label', `Loudest moment ${show(top)} decibels. Reset`);
  };
  write();
  const scale = h('div.scale', { 'aria-hidden': 'true' }, [0, -12, -24, -36, -48, -60].map((v) => { const m = h('span', {}, String(v).replace('-', '\u2212')); m.style.top = `${(1 - share(v)) * 100}%`; return m; }));
  const el = h('div.meter', {}, number, h('div.bars', {}, sides.map((s) => s.el), scale));
  return {
    el, reset,
    /** `peaks` are the highest sample of each side since the last call, 1 being full scale. */
    update(peaks) {
      const now = performance.now(), fall = (FALL * (now - last)) / 1000;
      last = now;
      sides.forEach((s, i) => {
        const level = dB(peaks[i]);
        s.level = Math.max(level, s.level - fall, -200);
        if (level >= s.peak || now - s.since > HOLD) { s.peak = s.level; s.since = level >= s.peak ? now : s.since; }
        s.bar.style.transform = `scaleY(${share(s.level)})`;
        s.line.style.bottom = `${share(s.peak) * 100}%`;
        s.line.hidden = s.peak <= FLOOR;
        const value = Math.round(Math.max(FLOOR, Math.min(0, s.level)));
        if (s.value !== value) { s.value = value; s.el.setAttribute('aria-valuenow', value); }
      });
      const loudest = dB(Math.max(...peaks));
      if (loudest > top) { top = loudest; write(); }
    },
  };
}
