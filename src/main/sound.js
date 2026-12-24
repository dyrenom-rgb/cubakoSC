import { spawn } from 'node:child_process';
import { BOTH_SIDES, FFMPEG, run, shipped } from './ffmpeg.js';

// Cleans one sound track of a file: takes out steady background noise, and makes a voice clear and evenly loud.
// The result starts at the file's own zero and stays in step with it, so it can stand in for the track anywhere.

const RATE = 48000, BLOCK = RATE / 20; // loudness is looked at in steps of 50 ms, over the whole range, as hiss is mostly high up
const REDUCE = { light: 10, medium: 18, strong: 30 }; // dB
const SAMPLE = 0.5; // seconds of quiet that the noise is learned from
const within = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** The level in dB of every 50 ms of a track. */
function levels(file, index) {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ['-v', 'error', '-i', file, '-map', `0:a:${index}`, '-af', 'aresample=async=1:first_pts=0', '-ac', '1', '-ar', String(RATE), '-f', 's16le', 'pipe:1'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [];
    let sum = 0, count = 0, rest = Buffer.alloc(0), err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    p.stdout.on('data', (d) => {
      const b = rest.length ? Buffer.concat([rest, d]) : d, end = b.length - (b.length % 2);
      for (let i = 0; i < end; i += 2) {
        sum += (b.readInt16LE(i) / 32768) ** 2;
        if (++count === BLOCK) { out.push(10 * Math.log10(sum / BLOCK + 1e-12)); sum = count = 0; }
      }
      rest = b.subarray(end);
    });
    p.on('error', reject);
    p.on('close', (code) => (code ? reject(new Error(err.trim() || 'The sound could not be read.')) : resolve(out)));
  });
}

/** The quietest half second that is not plain silence: { at, level } in seconds and dB, or null. */
export function quietest(list) {
  const size = SAMPLE * 20;
  let best = null;
  for (let i = 0; i + size <= list.length; i++) {
    const part = list.slice(i, i + size);
    if (part.some((v) => v < -85)) continue; // nothing was being recorded here, so there is no noise to learn
    const level = part.reduce((a, b) => a + b, 0) / size;
    if (!best || level < best.level) best = { at: i / 20, level };
  }
  return best;
}
/** How loud the louder parts are, in dB. */
export const loudest = (list) => { const s = list.filter((v) => v > -70).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length * 0.9)] : null; };

/** RNNoise: a small neural network that knows what a voice sounds like. FFmpeg runs it; the file holds only its numbers. */
const VOICE = shipped('voice.rnnn', '../../build/voice.rnnn');
/** A path inside a filter: escaped once for the option and once for the graph. */
export const inFilter = (file) => file.replaceAll('\\', '/').replace(/[:']/g, '\\$&').replace(/[\\'[\],;]/g, '\\$&');

export async function cleanArgs(file, index, { clean, enhance, mono }) {
  const list = await levels(file, index), quiet = quietest(list), loud = loudest(list), chains = [];
  let from = `[0:a:${index}]${mono ? `${BOTH_SIDES},` : ''}aresample=48000:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo`;
  if (clean === 'voice') {
    // Twice, as the second pass finds what the first one left. Each gives its sound back 479 samples late, which is cut off again.
    // The cut can leave a first chunk of 2 samples, which FLAC refuses, so the chunks are made anew.
    const rnn = `arnndn=m=${inFilter(VOICE)}`;
    chains.push(`${from},highpass=f=60,apad=pad_dur=0.1,${rnn},${rnn},atrim=start_sample=958,asetpts=PTS-STARTPTS,asetnsamples=4096:p=0[c]`);
    from = '[c]anull';
  } else if (clean !== 'off' && quiet && loud !== null) {
    // 6 dB of room takes out all of the noise in the pauses; more starts to eat consonants.
    const floor = within(quiet.level + 6, -80, -20), afftdn = `afftdn=nr=${REDUCE[clean]}:nf=${floor.toFixed(1)}`;
    // The filter gives its sound back 1200 samples late, which is cut off again.
    if (loud - quiet.level > 8) {
      // A pause was found: it is played to the filter first, so it knows this noise, and then cut off.
      chains.push(`${from},highpass=f=60,asplit[a][b]`, `[a]atrim=start=${quiet.at}:duration=${SAMPLE},asetpts=PTS-STARTPTS,apad=whole_dur=${SAMPLE}[n]`, '[b]apad=pad_dur=0.1[s]',
        `[n][s]concat=n=2:v=0:a=1,asendcmd=c='0.05 afftdn sn start;0.4 afftdn sn stop',${afftdn},atrim=start_sample=${SAMPLE * 48000 + 1200},asetpts=PTS-STARTPTS[c]`);
    } else chains.push(`${from},highpass=f=60,apad=pad_dur=0.1,${afftdn},atrim=start_sample=1200,asetpts=PTS-STARTPTS[c]`); // no pause: only a general hiss
    from = '[c]anull';
  }
  if (enhance && loud !== null) {
    // To a known level first, so that the compressor works the same on quiet and loud recordings.
    const voice = `highpass=f=80,equalizer=f=250:t=q:w=1:g=-2,equalizer=f=3500:t=q:w=0.9:g=3,volume=${within(-20 - loud, -24, 30).toFixed(1)}dB,acompressor=threshold=-24dB:ratio=3:attack=8:release=160`;
    const heard = await run(['-i', file, '-filter_complex', [...chains, `${from},${voice},ebur128=framelog=quiet[o]`].join(';'), '-map', '[o]', '-f', 'null', '-']);
    const loudness = Number([...heard.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].at(-1)?.[1] ?? -16);
    chains.push(`${from},${voice},volume=${(loudness < -60 ? 0 : within(-16 - loudness, -20, 20)).toFixed(1)}dB,alimiter=limit=0.9:level=0:latency=1[o]`);
  } else chains.push(`${from}[o]`);
  return ['-i', file, '-filter_complex', chains.join(';'), '-map', '[o]', '-ar', '48000', '-sample_fmt', 's16', '-c:a', 'flac'];
}
