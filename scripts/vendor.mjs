// Fetches the exact FFmpeg that cubakoSC ships into vendor/, and refuses any other file.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const URL = 'https://github.com/GyanD/codexffmpeg/releases/download/9.0.2/ffmpeg-9.0.2-full_build.zip';
const EXE = '589e50b766d251afdf181dd664d40bd94407e200b019989fd7468c7d118a28d0';
const right = (file) => fs.existsSync(file) && createHash('sha256').update(fs.readFileSync(file)).digest('hex') === EXE;

if (right('vendor/ffmpeg.exe') && fs.existsSync('vendor/FFMPEG-LICENSE.txt')) console.log('vendor/ is ready');
else {
  fs.mkdirSync('vendor', { recursive: true });
  const tmp = fs.mkdtempSync(path.join('vendor', 'tmp-'));
  try {
    const res = await fetch(URL);
    if (!res.ok) throw new Error(`Download failed: ${res.status}`);
    fs.writeFileSync(path.join(tmp, 'ffmpeg.zip'), Buffer.from(await res.arrayBuffer()));
    // Windows' own tar reads zip files; another tar on the PATH may not.
    execFileSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', 'ffmpeg.zip'], { cwd: tmp });
    const from = path.join(tmp, 'ffmpeg-9.0.2-full_build');
    if (!right(path.join(from, 'bin', 'ffmpeg.exe'))) throw new Error('This is not the expected ffmpeg.exe');
    fs.copyFileSync(path.join(from, 'bin', 'ffmpeg.exe'), 'vendor/ffmpeg.exe');
    fs.copyFileSync(path.join(from, 'LICENSE'), 'vendor/FFMPEG-LICENSE.txt');
    console.log('vendor/ is ready');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
