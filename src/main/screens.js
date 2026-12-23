import { screen } from 'electron';
import koffi from 'koffi';

// Screen capture addresses monitors by graphics card and output number, which only DXGI can tell us.
const dxgi = koffi.load('dxgi.dll');
const CreateDXGIFactory1 = dxgi.func('int32_t __stdcall CreateDXGIFactory1(uint8_t* iid, _Out_ void** factory)');
const Enum = koffi.proto('int32_t __stdcall DxgiEnum(void* self, uint32_t index, _Out_ void** item)');
const GetDesc = koffi.proto('int32_t __stdcall DxgiOutputDesc(void* self, _Out_ uint8_t* desc)');
const Release = koffi.proto('uint32_t __stdcall DxgiRelease(void* self)');
const FACTORY1 = Buffer.from('78ae0a776ff2ba4da829253c83d1b387', 'hex');

const method = (obj, n) => koffi.decode(koffi.decode(obj, 'void*'), n * koffi.sizeof('void*'), 'void*');
const release = (obj) => koffi.call(method(obj, 2), Release, obj);
function* each(obj, slot) {
  for (let i = 0; ; i++) {
    const out = [null];
    if (koffi.call(method(obj, slot), Enum, obj, i, out) !== 0) return;
    try { yield [i, out[0]]; } finally { release(out[0]); }
  }
}

function outputs() {
  const made = [null], found = [];
  if (CreateDXGIFactory1(FACTORY1, made) !== 0) return found;
  for (const [adapter, a] of each(made[0], 12)) for (const [index, o] of each(a, 7)) {
    const d = Buffer.alloc(96); // DXGI_OUTPUT_DESC: name, rectangle, attached, rotation, monitor handle
    if (koffi.call(method(o, 7), GetDesc, o, d) !== 0 || !d.readInt32LE(80)) continue;
    const [x, y, right, bottom] = [64, 68, 72, 76].map((at) => d.readInt32LE(at));
    found.push({ id: d.toString('utf16le', 0, 64).split('\0')[0], adapter, index, handle: String(d.readBigUInt64LE(88)), x, y, w: right - x, h: bottom - y });
  }
  release(made[0]);
  return found;
}

/** Connected monitors in Windows' own order: { id, label, main, adapter, index, handle, x, y, w, h } in real pixels. */
export function listScreens() {
  let list = [];
  try { list = outputs(); } catch (e) { console.warn('Could not list screens:', e.message); }
  if (!list.some((s) => s.x === 0 && s.y === 0)) {
    const { size, scaleFactor } = screen.getPrimaryDisplay();
    list = [{ id: 'main', adapter: 0, index: 0, handle: '0', x: 0, y: 0, w: Math.round(size.width * scaleFactor), h: Math.round(size.height * scaleFactor) }];
  }
  list.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  return list.map((s, i) => ({ ...s, label: `Screen ${i + 1}`, main: s.x === 0 && s.y === 0 }));
}
