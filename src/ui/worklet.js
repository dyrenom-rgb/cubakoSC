registerProcessor('tap', class extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(4096); this.at = 0; }
  process([input]) {
    for (let i = 0; i < 128; i++) for (let c = 0; c < 4; c++) this.buf[this.at++] = input[c]?.[i] ?? 0;
    if (this.at === this.buf.length) {
      this.port.postMessage(this.buf.buffer, [this.buf.buffer]);
      this.buf = new Float32Array(4096);
      this.at = 0;
    }
    return true;
  }
});
