// Hidden page: desktop sound on channels 0-1, microphone on 2-3, streamed to the main process.
// The sound is read from a queue. Nothing here has to be ready in time, so a game that keeps the PC busy can delay it but not break it.
import { resampler, SoundMix, toStereo } from '../shared/soundmix.js';

const QUEUE = 500; // chunks of 10 ms that may wait
let mix, live = [], timer;

const capture = {
  // Exactly what the PC plays, in stereo. Without these it is treated like a phone call: one channel, with noise removal and automatic volume.
  async pc() {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 1 }, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 } });
    stream.getVideoTracks().forEach((t) => { t.enabled = false; });
    if (!stream.getAudioTracks().length) throw new Error('no desktop sound');
    return stream;
  },
  mic: () => navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } }),
};

async function listen(which, track, into) {
  const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: QUEUE }).readable.getReader();
  let rate, convert;
  for (;;) {
    const { value: data, done } = await reader.read();
    if (done || into !== mix) break;
    const channels = Array.from({ length: data.numberOfChannels }, (_, planeIndex) => {
      const plane = new Float32Array(data.numberOfFrames);
      data.copyTo(plane, { planeIndex, format: 'f32-planar' });
      return plane;
    });
    if (rate !== data.sampleRate) { rate = data.sampleRate; convert = resampler(rate); }
    into.push(which, data.timestamp, convert(toStereo(channels)));
    data.close();
  }
  into.stop(which);
}

async function build(tracks) {
  live.forEach((s) => s.getTracks().forEach((t) => t.stop()));
  live = [];
  clearInterval(timer);
  const own = mix = new SoundMix((block) => window.cubakosc.samples(block.buffer));
  timer = setInterval(() => own.tick(), 100);
  const failed = [];
  for (const t of tracks) {
    try {
      const stream = await capture[t]();
      if (own !== mix) { stream.getTracks().forEach((x) => x.stop()); return failed; } // built again meanwhile
      live.push(stream);
      listen(t === 'pc' ? 0 : 1, stream.getAudioTracks()[0], own).catch(console.error);
    } catch (e) { failed.push(`${t === 'pc' ? 'Desktop sound' : 'Microphone'}: ${e.message}`); }
  }
  return failed;
}

window.startAudio = async (tracks) => {
  const failed = await build(tracks);
  // Headphones plugged in or out: follow the new default device.
  let wait;
  navigator.mediaDevices.addEventListener('devicechange', () => {
    clearTimeout(wait);
    wait = setTimeout(() => build(tracks), 700);
  });
  return failed;
};
