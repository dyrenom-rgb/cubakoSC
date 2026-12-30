import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { blurBox, isSilent, clipLength, contain, cropPixels, even, layerRect, outputLayout, RATIOS, startOf, totalLength } from '../shared/geometry.js';
import { reachOf } from '../shared/shape.js';

/** A file that comes with the app: beside it once installed, in the project while it is being built. */
export const shipped = (name, own) => [process.resourcesPath && path.join(process.resourcesPath, name), path.join(import.meta.dirname, own)].find((p) => p && existsSync(p));
export const FFMPEG = shipped('ffmpeg.exe', '../../vendor/ffmpeg.exe') ?? 'ffmpeg';

/** Runs ffmpeg to completion. `input` is a list of Buffers fed to stdin. */
export function run(args, { input, onProgress, signal, allowFail } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ['-hide_banner', '-nostats', ...(onProgress ? ['-progress', 'pipe:1'] : []), ...args],
      { windowsHide: true, signal, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-20000); });
    p.stdout.on('data', (d) => {
      const m = onProgress && /out_time_us=(\d+)/.exec(d);
      if (m) onProgress(Number(m[1]) / 1e6);
    });
    if (input) {
      p.stdin.on('error', () => {}); // ffmpeg closing early is reported through its exit code
      Readable.from(input).pipe(p.stdin);
    }
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0 || allowFail) resolve(err);
      else reject(new Error(err.trim().split('\n').slice(-3).join('\n') || `ffmpeg exited with ${code}`));
    });
  });
}

export function parseProbe(text) {
  const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(text);
  const v = /Video:.*?[ ,](\d{2,5})x(\d{2,5})/.exec(text);
  const line = /Video:[^\n]*/.exec(text)?.[0] ?? '';
  const tracks = [], mono = [];
  // Our own files name their audio tracks; anything else counts as ordinary sound.
  for (const part of text.split(/Stream #0:/).slice(1)) {
    if (!/^\d+[^\n]*: Audio:/.test(part)) continue;
    tracks.push(/handler_name\s*:\s*Microphone/.test(part) ? 'mic' : 'pc');
    mono.push(/^[^\n]* Hz, (mono|1 channels)/.test(part));
  }
  return {
    duration: d ? d[1] * 3600 + d[2] * 60 + Number(d[3]) : 0,
    width: v ? Number(v[1]) : 0,
    height: v ? Number(v[2]) : 0,
    // Read the way the browser does, so the export matches the preview: it goes by size unless every colour tag is set.
    matrix: /\((?:\w+, )?(?:bt470bg|smpte170m)(?!\/unknown|\/\w+\/unknown)/.test(line) ? 'bt601' : /[(, ]bt709[,/)]/.test(line) && !/unknown/.test(line) ? 'bt709' : v && Number(v[2]) >= 720 ? 'bt709' : 'bt601',
    tracks,
    mono,
  };
}
/** Puts mono on both sides at full level, as the browser does. FFmpeg's own way would make it 3 dB quieter. */
export const BOTH_SIDES = 'pan=stereo|c0=c0|c1=c0';
export const probe = async (file) => parseProbe(await run(['-i', file], { allowFail: true }));

const ENCODERS = {
  hevc_nvenc: { capture: ['-preset', 'p4', '-rc', 'vbr', '-cq', '23', '-b:v', '0', '-maxrate', '24M', '-bufsize', '48M', '-bf', '3', '-forced-idr', '1'], gpu: true },
  h264_nvenc: { capture: ['-preset', 'p4', '-rc', 'vbr', '-cq', '21', '-b:v', '0', '-maxrate', '24M', '-bufsize', '48M', '-bf', '0', '-forced-idr', '1'], file: ['-preset', 'p5', '-rc', 'vbr', '-cq', '19', '-b:v', '0'], gpu: true },
  h264_amf: { capture: ['-rc', 'vbr_peak', '-b:v', '12M', '-maxrate', '24M', '-bf', '0'], file: ['-rc', 'cqp', '-qp_i', '19', '-qp_p', '21'], gpu: true, stacked: 'nv12' },
  h264_qsv: { capture: ['-global_quality', '21', '-maxrate', '24M', '-bf', '0'], file: ['-global_quality', '19'], format: 'nv12' },
  libx264: { capture: ['-preset', 'veryfast', '-tune', 'zerolatency', '-crf', '21', '-maxrate', '24M', '-bufsize', '48M'], file: ['-preset', 'medium', '-crf', '18'], format: 'yuv420p' },
};

let chosen;
/** First hardware encoder that really works on this PC, else the CPU one. */
export function pickEncoder() {
  chosen ??= (async () => {
    for (const name of ['h264_nvenc', 'h264_amf', 'h264_qsv']) {
      try {
        await run([...captureArgs({ encoder: name, fps: 30, tracks: [], limit: ['-frames:v', '3'] }), '-f', 'null', '-']);
        return name;
      } catch { /* not this GPU */ }
    }
    return 'libx264';
  })();
  return chosen;
}

let hevcProbe;
/** Only capture may use HEVC. Keep editor exports and compatibility copies in H.264. */
export async function pickCaptureEncoder(compact) {
  const standard = await pickEncoder();
  if (!compact || standard !== 'h264_nvenc') return standard;
  hevcProbe ??= run([...captureArgs({ encoder: 'hevc_nvenc', fps: 60, limit: ['-frames:v', '8'] }),
    '-f', 'mpegts', '-']).then(() => 'hevc_nvenc', () => standard);
  return hevcProbe;
}

function videoSource({ encoder, fps, window, screens }) {
  const download = `hwdownload,format=bgra${encoder.format ? `,format=${encoder.format}` : ''}`;
  // A window keeps its first size: if it is resized, its picture is scaled to fit.
  if (window) {
    const { w = -2, h = -2 } = window.size ?? {};
    return `gfxcapture=hwnd=${window.hwnd}:max_framerate=${fps}:width=${w}:height=${h}:resize_mode=scale_aspect${encoder.gpu ? '' : `,${download}`}`;
  }
  // Desktop duplication works on the first graphics card; screens on another one need the other method.
  const grab = (s) => (s.adapter === 0 ? `ddagrab=output_idx=${s.index}:framerate=${fps}` : `gfxcapture=hmonitor=${s.handle}:max_framerate=${fps}`);
  if (screens.length === 1) return grab(screens[0]) + (encoder.gpu ? '' : `,${download}`);
  // Several screens become one wide picture, laid out the way they are arranged in Windows.
  const left = Math.min(...screens.map((s) => s.x)), top = Math.min(...screens.map((s) => s.y));
  const width = Math.max(...screens.map((s) => s.x + s.w)) - left, height = Math.max(...screens.map((s) => s.y + s.h)) - top;
  const tooBig = width > 4096 || height > 4096; // the most H.264 hardware accepts
  return [...screens.map((s, i) => `${grab(s)},hwdownload,format=bgra[s${i}]`),
    `${screens.map((_, i) => `[s${i}]`).join('')}xstack=inputs=${screens.length}:fill=black:layout=${screens.map((s) => `${s.x - left}_${s.y - top}`).join('|')}`
      + (tooBig ? ',scale=4096:4096:force_original_aspect_ratio=decrease:force_divisible_by=2' : '') + `,format=${encoder.format ?? encoder.stacked ?? 'bgra'}`].join(';');
}

/** Encode the screen once. Silent captures can use this stream directly. */
export function captureArgs({ encoder, fps, window, screens = [{ adapter: 0, index: 0 }], limit = [] }) {
  const e = ENCODERS[encoder];
  const source = videoSource({ encoder: e, fps, window, screens });
  return ['-f', 'lavfi', '-i', source, '-map', '0:v', ...limit, '-c:v', encoder, ...e.capture, '-g', String(fps)];
}

/**
 * Screen in, encoded H.264/AAC out (container is the caller's choice).
 * Sound arrives on stdin as 48 kHz float, 4 channels: PC left/right, mic left/right.
 * Copy already encoded video from fd 3 without decoding it.
 */
export function muxArgs(tracks) {
  const pan = { pc: 'c0=c0|c1=c1', mic: 'c0=c2|c1=c3' };
  return ['-probesize', '32', '-analyzeduration', '1', '-f', 'mpegts', '-i', 'pipe:3',
    '-probesize', '32', '-analyzeduration', '0', '-thread_queue_size', '512',
    '-f', 'f32le', '-ar', '48000', '-ch_layout', '4.0', '-i', 'pipe:0',
    '-filter_complex', `[1:a]asplit=${tracks.length}${tracks.map((t) => `[${t}i]`).join('')};`
      + tracks.map((t) => `[${t}i]pan=stereo|${pan[t]}[${t}]`).join(';'),
    '-map', '0:v', ...tracks.flatMap((t) => ['-map', `[${t}]`]), '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k'];
}

const trackNames = (tracks) => tracks.flatMap((t, i) => [`-metadata:s:a:${i}`, `handler_name=${t === 'mic' ? 'Microphone' : 'PC audio'}`]);

/**
 * MPEG-TS to a normal MP4 without re-encoding. Each part is a file path or a list of Buffers;
 * a capture that had to reconnect has several, and each one starts its own clock.
 */
export async function remux(parts, out, tracks) {
  const one = (part, file) => {
    const buffers = Array.isArray(part);
    return run(['-y', '-fflags', '+genpts', '-f', 'mpegts', '-i', buffers ? 'pipe:0' : part,
      '-map', '0:v', '-map', '0:a?', '-c', 'copy', ...trackNames(tracks), '-movflags', '+faststart', '-f', 'mp4', file],
    buffers ? { input: part } : {});
  };
  if (parts.length === 1) return one(parts[0], out);
  const pieces = [], list = `${out}.txt`;
  try {
    for (const [i, part] of parts.entries()) {
      const piece = `${out}.${i}`;
      // A piece cut off before its first full picture has nothing to keep.
      try { await one(part, piece); pieces.push(piece); } catch (e) { await fs.rm(piece, { force: true }); if (i === parts.length - 1 && !pieces.length) throw e; }
    }
    await fs.writeFile(list, pieces.map((p) => `file '${p.replaceAll('\\', '/').replaceAll("'", "'\\''")}'`).join('\n'));
    await run(['-y', '-f', 'concat', '-safe', '0', '-i', list, '-map', '0', '-c', 'copy', ...trackNames(tracks), '-movflags', '+faststart', '-f', 'mp4', out]);
  } finally {
    for (const f of [...pieces, list]) await fs.rm(f, { force: true });
  }
}

const n = (x) => x.toFixed(4);

/** Scales a source and brings it to one colour format, so clips, layers and text all match. */
const picture = ({ info }, w, h) => `scale=${w}:${h}:flags=lanczos:in_color_matrix=${info.matrix}:out_color_matrix=bt709:out_range=tv,format=yuv420p`;

/**
 * clips: [{ file, info, start, end, crop, hidden, audio: { pc, mic } }], played in order; a hidden one is black
 * layers: [{ file, info, start, end, at, x, y, w, audio }], videos on top, lowest first
 * `cleaned` on any of these holds files that stand in for its sound tracks, by track number
 * audios: [{ file, info, start, end, at, audio, only }], sound laid under everything; `only` names the one track to take from the file
 * stills: [{ file, at, len }], transparent pictures of the whole frame (text, paint), lowest first
 * edit: { ratio, fit, sound: { pc, mic }, volume: { pc, mic } }
 * span: { start, end }, only this part of the timeline
 * output: { format: 'mp4' | 'gif', shortSide, fps }
 */
export function exportArgs({ clips, layers = [], audios = [], blurs = [], stills = [], edit, output, encoder, out, span = null }) {
  const ratio = RATIOS[edit.ratio] ?? null;
  const first = clips[0], { fps } = output;
  const { width, height } = outputLayout({
    srcW: first.info.width, srcH: first.info.height, crop: first.crop, ratio, fit: edit.fit, shortSide: output.shortSide,
  });
  const gif = output.format === 'gif';
  const total = totalLength(clips);
  const inputs = [], chains = [], sounds = [];
  const open = (...args) => inputs.push(args) - 1;
  const cut = (c) => open('-ss', n(c.start), '-t', n(clipLength(c)), '-i', c.file);
  /** Where track k of something is heard from: the file itself, or its cleaned copy. */
  const track = (c, input, k) => (c.cleaned?.[k] ? `[${open('-ss', n(c.start), '-t', n(clipLength(c)), '-i', c.cleaned[k])}:a:0]` : `[${input}:a:${k}]${c.info.mono?.[k] ? `${BOTH_SIDES},` : ''}`);
  /** Adds one stretch of sound. `levels` are { volume, fadeIn, fadeOut }, applied one after another. */
  const sound = (pad, at, len, levels) => {
    if (gif || levels.some(isSilent)) return;
    const fades = levels.flatMap((l) => [l.fadeIn > 0 && `afade=t=in:st=0:d=${n(l.fadeIn)}`, l.fadeOut > 0 && `afade=t=out:st=${n(Math.max(0, len - l.fadeOut))}:d=${n(l.fadeOut)}`].filter(Boolean));
    chains.push([`${pad}volume=${n(levels.reduce((v, l) => v * l.volume, 1))}`, 'aresample=48000:async=1:first_pts=0', 'aformat=sample_fmts=fltp:channel_layouts=stereo', 'apad',
      `atrim=duration=${n(len)}`, 'asetpts=PTS-STARTPTS', ...fades, `adelay=delays=${Math.round(at * 48000)}S:all=1`].join(',') + `[s${sounds.length}]`);
    sounds.push(`[s${sounds.length}]`);
  };

  clips.forEach((c, i) => {
    const len = clipLength(c), at = startOf(clips, i), heard = c.info.tracks.map((t, k) => [t, k]).filter(([t]) => edit.sound[t] && !isSilent(c.audio[t]));
    const input = c.hidden && !heard.length ? null : c.info.still ? open('-i', c.file) : cut(c);
    const p = cropPixels({ srcW: c.info.width, srcH: c.info.height, crop: c.crop });
    const box = contain(p.cw, p.ch, width, height);
    if (c.hidden) chains.push(`color=c=black:s=${width}x${height}:r=${fps}:d=${n(len)},setsar=1,format=yuv420p,settb=1/${fps}[v${i}]`);
    else if (c.info.still) chains.push(`[${input}:v:0]crop=${p.cw}:${p.ch}:${p.cx}:${p.cy},scale=${box.w}:${box.h}:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuv420p,`
      + `pad=${width}:${height}:${Math.floor(box.x)}:${Math.floor(box.y)}:black,setsar=1,loop=loop=-1:size=1:start=0,settb=1/${fps},setpts=N,trim=duration=${n(len)},setpts=PTS-STARTPTS[v${i}]`);
    else chains.push(`[${input}:v:0]setpts=PTS-STARTPTS,crop=${p.cw}:${p.ch}:${p.cx}:${p.cy},${picture(c, box.w, box.h)},`
      + `pad=${width}:${height}:${Math.floor(box.x)}:${Math.floor(box.y)}:black,setsar=1,fps=${fps},`
      + `tpad=stop_mode=clone:stop_duration=1,trim=duration=${n(len)},setpts=PTS-STARTPTS,settb=1/${fps}[v${i}]`);
    for (const [t, k] of heard) sound(track(c, input, k), at, len, [{ volume: edit.volume[t] }, c.audio[t]]);
  });
  let video = '[v0]';
  if (clips.length > 1) {
    chains.push(`${clips.map((c, i) => `[v${i}]`).join('')}concat=n=${clips.length}:v=1:a=0,fps=${fps},settb=1/${fps}[joined]`);
    video = '[joined]';
  }

  let top = 0;
  const lay = (pad, x, y) => { chains.push(`${video}${pad}overlay=x=${x}:y=${y}:eof_action=pass[o${top}]`); video = `[o${top++}]`; };
  for (const l of layers) {
    const len = Math.min(clipLength(l), total - l.at);
    if (len <= 0) continue;
    const r = layerRect(l, l.info, width, height), pad = `[l${top}]`;
    if (l.info.still) {
      const input = open('-i', l.file);
      chains.push(`[${input}:v:0]scale=${even(r.w)}:${even(r.h)}:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuva420p,setsar=1,loop=loop=-1:size=1:start=0,settb=1/${fps},setpts=N,trim=duration=${n(len)},setpts=PTS+${n(l.at)}/TB${pad}`);
      lay(pad, Math.round(r.x), Math.round(r.y));
      continue;
    }
    const input = cut(l);
    chains.push(`[${input}:v:0]setpts=PTS-STARTPTS,${picture(l, even(r.w), even(r.h))},setsar=1,fps=${fps},tpad=stop_mode=clone:stop_duration=1,trim=duration=${n(len)},setpts=PTS-STARTPTS+${n(l.at)}/TB${pad}`);
    lay(pad, Math.round(r.x), Math.round(r.y));
    l.info.tracks.forEach((t, k) => isSilent(l.audio) || sound(track(l, input, k), l.at, len, [l.audio]));
  }
  for (const a of gif ? [] : audios) {
    const len = Math.min(clipLength(a), total - a.at);
    if (len <= 0 || isSilent(a.audio)) continue;
    const input = cut(a);
    a.info.tracks.forEach((t, k) => (!a.only || a.only === t) && sound(track(a, input, k), a.at, len, [a.audio]));
  }
  for (const b of blurs) {
    const len = Math.min(b.len, total - b.at);
    if (len <= 0) continue;
    const p = blurBox(b, width, height);
    if (p.w < 1 || p.h < 1) continue;
    const enable = `between(t,${n(b.at)},${n(b.at + len)})`;
    if (Math.abs(p.angle) < 0.01) {
      const x1 = Math.max(0, Math.min(width - 1, Math.round(p.cx - p.w / 2))), y1 = Math.max(0, Math.min(height - 1, Math.round(p.cy - p.h / 2)));
      const x2 = Math.max(x1 + 1, Math.min(width, Math.round(p.cx + p.w / 2))), y2 = Math.max(y1 + 1, Math.min(height, Math.round(p.cy + p.h / 2)));
      const bw = x2 - x1, bh = y2 - y1;
      chains.push(`${video}split[bm${top}][bs${top}]`);
      chains.push(`[bs${top}]format=rgba,crop=${bw}:${bh}:${x1}:${y1},scale=${p.sw}:${p.sh}:flags=area,scale=${bw}:${bh}:flags=bilinear,scale=out_color_matrix=bt709:out_range=tv,format=yuva420p[bl${top}]`);
      chains.push(`[bm${top}][bl${top}]overlay=x=${x1}:y=${y1}:enable='${enable}'[o${top}]`);
      video = `[o${top++}]`;
    } else {
      const r = reachOf(p), bw = Math.max(1, Math.round(p.w)), bh = Math.max(1, Math.round(p.h));
      const rx = Math.round(r.x), ry = Math.round(r.y), rw = Math.max(1, Math.ceil(r.w)), rh = Math.max(1, Math.ceil(r.h));
      if (rx + rw <= 0 || ry + rh <= 0 || rx >= width || ry >= height) continue;
      const padL = Math.max(0, -rx), padT = Math.max(0, -ry), padR = Math.max(0, rx + rw - width), padB = Math.max(0, ry + rh - height);
      const smear = padL || padT || padR || padB ? `pad=${width + padL + padR}:${height + padT + padB}:${padL}:${padT}:black,fillborders=left=${Math.min(padL, width - 1)}:right=${Math.min(padR, width - 1)}:top=${Math.min(padT, height - 1)}:bottom=${Math.min(padB, height - 1)}:mode=smear,` : '';
      chains.push(`${video}split[bm${top}][bs${top}]`);
      chains.push(`[bs${top}]format=rgba,${smear}crop=${rw}:${rh}:${rx + padL}:${ry + padT},rotate=${n(-p.a)}:ow=${bw}:oh=${bh}:fillcolor=0x00000000,scale=${p.sw}:${p.sh}:flags=area,scale=${bw}:${bh}:flags=bilinear,rotate=${n(p.a)}:ow=${rw}:oh=${rh}:fillcolor=0x00000000,scale=out_color_matrix=bt709:out_range=tv,format=yuva420p[bl${top}]`);
      chains.push(`[bm${top}][bl${top}]overlay=x=${rx}:y=${ry}:enable='${enable}'[o${top}]`);
      video = `[o${top++}]`;
    }
  }
  for (const s of stills) {
    const len = Math.min(s.len, total - s.at);
    if (len <= 0) continue;
    const input = open('-i', s.file), pad = `[l${top}]`;
    chains.push(`[${input}:v:0]scale=out_color_matrix=bt709:out_range=tv,format=yuva420p,loop=loop=-1:size=1:start=0,settb=1/${fps},setpts=N,trim=duration=${n(len)},setpts=PTS+${n(s.at)}/TB${pad}`);
    lay(pad, 0, 0);
  }
  if (gif) chains.push(`${video}split[g1][g2];[g1]palettegen=stats_mode=diff[p];[g2][p]paletteuse=dither=bayer:bayer_scale=4[g]`);
  else {
    chains.push(`${video}setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv,format=yuv420p[v]`);
    chains.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${n(total)}[quiet]`);
    chains.push(`[quiet]${sounds.join('')}amix=inputs=${sounds.length + 1}:normalize=0:duration=first,alimiter=limit=0.95:level=0,aresample=48000[a]`);
  }

  // Hardware encoders reject very small frames.
  const enc = Math.min(width, height) < 256 ? 'libx264' : encoder;
  return ['-y', ...inputs.flat(),
    '-filter_complex', chains.join(';'),
    ...(gif ? ['-map', '[g]', '-loop', '0', '-f', 'gif']
      : ['-map', '[v]', '-map', '[a]', '-c:v', enc, ...ENCODERS[enc].file, '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-f', 'mp4']),
    ...(span ? ['-ss', n(span.start), '-t', n(span.end - span.start)] : ['-t', n(total)]), out];
}
