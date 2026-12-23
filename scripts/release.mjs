// Completes dist/latest after electron-builder: portable zip, source, list of parts (SBOM) and checksums.
import { execFileSync, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const OUT = 'dist/latest';
const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const name = `cubakoSC-v${version}`, out = (f) => path.join(OUT, f);
const sha = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// The data folder beside the program is what makes the zip keep everything to itself.
execFileSync('powershell', ['-NoProfile', '-Command', `Compress-Archive -Update -Path build/data -DestinationPath '${out(`${name}-windows-x64-portable.zip`)}'`], { stdio: 'inherit' });
execFileSync('git', ['archive', '--format=zip', `--prefix=${name}/`, '-o', out(`${name}-source.zip`), 'HEAD']);

// npm knows Koffi; Electron and FFmpeg are shipped too, but npm sees them as tools or not at all.
const sbom = JSON.parse(execSync('npm sbom --omit=dev --sbom-format cyclonedx', { encoding: 'utf8', maxBuffer: 1e8 }));
const electron = JSON.parse(fs.readFileSync('node_modules/electron/package.json', 'utf8')).version;
sbom.components = sbom.components.filter((c) => !/koffi-(?!win32-x64)/.test(c.name));
const kept = new Set([sbom.metadata.component['bom-ref'], ...sbom.components.map((c) => c['bom-ref'])]);
sbom.dependencies = sbom.dependencies.filter((d) => kept.has(d.ref)).map((d) => ({ ...d, dependsOn: d.dependsOn?.filter((r) => kept.has(r)) }));
sbom.components.push(
  { 'bom-ref': `electron@${electron}`, type: 'framework', name: 'electron', version: electron, purl: `pkg:npm/electron@${electron}`, licenses: [{ license: { id: 'MIT' } }] },
  { 'bom-ref': 'ffmpeg@9.0.2', type: 'application', name: 'ffmpeg', version: '9.0.2', description: 'Full build by gyan.dev, unmodified, run as a separate program', licenses: [{ license: { id: 'GPL-3.0-or-later' } }], hashes: [{ alg: 'SHA-256', content: sha('vendor/ffmpeg.exe') }] },
);
fs.writeFileSync(out(`${name}-sbom.cdx.json`), JSON.stringify(sbom, null, 2));

const files = fs.readdirSync(OUT).filter((f) => f.startsWith(name) && !f.endsWith('.blockmap'));
fs.writeFileSync(out('SHA256SUMS.txt'), files.map((f) => `${sha(out(f))}  ${f}\n`).join(''));
console.log(files.join('\n'));
