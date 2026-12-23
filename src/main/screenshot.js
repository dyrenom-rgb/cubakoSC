import { desktopCapturer, screen } from 'electron';
import koffi from 'koffi';

// Windows' own screen copy takes a few hundredths of a second; Electron's capturer takes over half a second.
const user32 = koffi.load('user32.dll'), gdi32 = koffi.load('gdi32.dll');
const GetDC = user32.func('void* __stdcall GetDC(void* hwnd)');
const ReleaseDC = user32.func('int __stdcall ReleaseDC(void* hwnd, void* dc)');
const CreateCompatibleDC = gdi32.func('void* __stdcall CreateCompatibleDC(void* dc)');
const CreateCompatibleBitmap = gdi32.func('void* __stdcall CreateCompatibleBitmap(void* dc, int w, int h)');
const SelectObject = gdi32.func('void* __stdcall SelectObject(void* dc, void* obj)');
const BitBlt = gdi32.func('bool __stdcall BitBlt(void* dst, int x, int y, int w, int h, void* src, int sx, int sy, uint32_t op)');
const GetDIBits = gdi32.func('int __stdcall GetDIBits(void* dc, void* bmp, uint32_t start, uint32_t lines, _Out_ uint8_t* bits, _Inout_ uint8_t* info, uint32_t usage)');
const DeleteObject = gdi32.func('bool __stdcall DeleteObject(void* obj)');
const DeleteDC = gdi32.func('bool __stdcall DeleteDC(void* dc)');
const IsWindow = user32.func('bool __stdcall IsWindow(uintptr_t hwnd)');
export const windowExists = (hwnd) => IsWindow(Number(hwnd));
const GetForegroundWindow = user32.func('uintptr_t __stdcall GetForegroundWindow()');
export const activeWindow = () => String(GetForegroundWindow());
const SRCCOPY_LAYERED = 0x40cc0020;

function info(width, height) {
  const b = Buffer.alloc(40);
  b.writeUInt32LE(40, 0);
  b.writeInt32LE(width, 4);
  b.writeInt32LE(-height, 8); // negative: rows run top to bottom
  b.writeUInt16LE(1, 12);
  b.writeUInt16LE(32, 14);
  return b;
}

function copyScreen(left, top, width, height) {
  const bits = Buffer.alloc(width * height * 4);
  const dc = GetDC(null), mem = CreateCompatibleDC(dc), bmp = CreateCompatibleBitmap(dc, width, height);
  const old = SelectObject(mem, bmp);
  try {
    if (!BitBlt(mem, 0, 0, width, height, dc, left, top, SRCCOPY_LAYERED)) return null;
    SelectObject(mem, old);
    if (GetDIBits(mem, bmp, 0, height, bits, info(width, height), 0) !== height) return null;
  } finally {
    SelectObject(mem, old);
    DeleteObject(bmp);
    DeleteDC(mem);
    ReleaseDC(null, dc);
  }
  const px = new Uint32Array(bits.buffer, bits.byteOffset, width * height);
  let any = 0;
  for (let i = 0; i < px.length; i++) { any |= px[i] & 0xffffff; px[i] |= 0xff000000; }
  return any ? bits : null; // some fullscreen games come out black this way
}

/** One monitor right now: { x, y, width, height, bits } in real pixels, with BGRA rows. */
export async function grabScreen(d) {
  const { x, y } = screen.dipToScreenRect(null, d.bounds);
  const width = Math.round(d.size.width * d.scaleFactor), height = Math.round(d.size.height * d.scaleFactor);
  const bits = copyScreen(x, y, width, height);
  if (bits) return { x, y, width, height, bits };
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height } });
  const image = (sources.find((s) => s.display_id === String(d.id)) ?? (sources.length === 1 ? sources[0] : null))?.thumbnail;
  if (!image || image.isEmpty()) throw new Error('Windows did not allow a screenshot just now.');
  return { x, y, ...image.getSize(), bits: image.toBitmap() };
}
