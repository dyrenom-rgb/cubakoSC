// Hidden page: desktop sound on channels 0-1, microphone on 2-3, streamed to the main process.
let ctx, merger, live = [];

async function connect(kind) {
  let stream;
  if (kind === 'pc') {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 1 }, audio: true });
    stream.getVideoTracks().forEach((t) => { t.enabled = false; });
    if (!stream.getAudioTracks().length) throw new Error('no desktop sound');
  } else {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } });
  }
  live.push(stream);
  const input = ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
  const stereo = new GainNode(ctx, { channelCount: 2, channelCountMode: 'explicit' }); // mono mics land in both ears
  const split = ctx.createChannelSplitter(2);
  input.connect(stereo).connect(split);
  const base = kind === 'pc' ? 0 : 2;
  split.connect(merger, 0, base);
  split.connect(merger, 1, base + 1);
}

async function build(tracks) {
  live.forEach((s) => s.getTracks().forEach((t) => t.stop()));
  live = [];
  await ctx?.close();
  ctx = new AudioContext({ sampleRate: 48000 });
  merger = ctx.createChannelMerger(4);
  await ctx.audioWorklet.addModule('worklet.js');
  const tap = new AudioWorkletNode(ctx, 'tap', { channelCount: 4, channelCountMode: 'explicit', channelInterpretation: 'discrete', outputChannelCount: [2] });
  tap.port.onmessage = (e) => window.cubakosc.samples(e.data);
  merger.connect(tap).connect(ctx.destination); // output is silent; it only keeps the graph running
  const failed = [];
  for (const t of tracks) {
    try { await connect(t); } catch (e) { failed.push(`${t === 'pc' ? 'Desktop sound' : 'Microphone'}: ${e.message}`); }
  }
  return failed;
}

window.startAudio = async (tracks) => {
  const failed = await build(tracks);
  // Headphones plugged in or out: follow the new default device.
  let timer;
  navigator.mediaDevices.addEventListener('devicechange', () => {
    clearTimeout(timer);
    timer = setTimeout(() => build(tracks), 700);
  });
  return failed;
};
