// Runs as a worker: one Windows drag that offers to move files. Electron's own drag only offers copies, and a drag
// holds up the thread it runs on, which must not be the one that records.
import koffi from 'koffi';
import { parentPort, workerData } from 'node:worker_threads';

const { files, thread } = workerData;
const user32 = koffi.load('user32.dll'), shell32 = koffi.load('shell32.dll'), ole32 = koffi.load('ole32.dll'), kernel32 = koffi.load('kernel32.dll');
const OleInitialize = ole32.func('int __stdcall OleInitialize(void* reserved)'), OleUninitialize = ole32.func('void __stdcall OleUninitialize()');
const ILCreateFromPath = shell32.func('void* __stdcall ILCreateFromPathW(str16 path)'), ILFree = shell32.func('void __stdcall ILFree(void* id)');
const SHCreateShellItemArrayFromIDLists = shell32.func('int __stdcall SHCreateShellItemArrayFromIDLists(uint32_t n, void** ids, _Out_ void** array)');
const SHDoDragDrop = shell32.func('int __stdcall SHDoDragDrop(void* hwnd, void* data, void* source, uint32_t effects, _Out_ uint32_t* effect)');
const AttachThreadInput = user32.func('bool __stdcall AttachThreadInput(uint32_t from, uint32_t to, bool attach)');
const RegisterClipboardFormat = user32.func('uint32_t __stdcall RegisterClipboardFormatW(str16 name)');
const GetCurrentThreadId = kernel32.func('uint32_t __stdcall GetCurrentThreadId()');
const GlobalAlloc = kernel32.func('void* __stdcall GlobalAlloc(uint32_t flags, size_t bytes)');
const GlobalLock = kernel32.func('void* __stdcall GlobalLock(void* h)'), GlobalUnlock = kernel32.func('bool __stdcall GlobalUnlock(void* h)');
const Format = koffi.struct('FORMATETC', { format: 'uint16_t', device: 'void*', aspect: 'uint32_t', index: 'int32_t', medium: 'uint32_t' });
const Medium = koffi.struct('STGMEDIUM', { medium: 'uint32_t', handle: 'void*', owner: 'void*' });
const Release = koffi.proto('uint32_t __stdcall Release(void* self)');
const BindToHandler = koffi.proto('int __stdcall BindToHandler(void* self, void* context, void* handler, void* iid, _Out_ void** out)');
const SetData = koffi.proto('int __stdcall SetData(void* self, FORMATETC* format, STGMEDIUM* medium, bool release)');

/** Calls method number `slot` of a COM object. */
const method = (object, slot, type) => koffi.decode(koffi.decode(koffi.decode(object, 'void*'), slot * koffi.sizeof('void*'), 'void*'), type).bind(null, object);
const guid = (s) => {
  const [a, b, c, d, e] = s.split('-'), out = Buffer.from(a + b + c + d + e, 'hex');
  out.subarray(0, 4).reverse();
  out.subarray(4, 6).reverse();
  out.subarray(6, 8).reverse();
  return out;
};
const DATA_OBJECT = guid('b8c0bd9f-ed24-455c-83e6-d5390c4fe8c4'), IDATAOBJECT = guid('0000010e-0000-0000-c000-000000000046');
const COPY = 1, MOVE = 2;
const check = (code, what) => { if (code < 0) throw new Error(`${what} (0x${(code >>> 0).toString(16)})`); };

const own = GetCurrentThreadId(), ids = [], held = [];
check(OleInitialize(null), 'Dragging did not start');
try {
  for (const f of files) {
    const id = ILCreateFromPath(f);
    if (id) ids.push(id);
  }
  if (!ids.length) throw new Error('Those files are no longer there.');
  const array = [null], data = [null];
  check(SHCreateShellItemArrayFromIDLists(ids.length, ids, array), 'Those files could not be dragged');
  held.push(array[0]);
  check(method(array[0], 3, BindToHandler)(null, DATA_OBJECT, IDATAOBJECT, data), 'Those files could not be dragged');
  held.push(data[0]);
  // Folders move what is dropped, also to another drive. Programs that only take copies still get one.
  const wish = GlobalAlloc(2, 4);
  koffi.encode(GlobalLock(wish), 'uint32_t', MOVE);
  GlobalUnlock(wish);
  check(method(data[0], 7, SetData)({ format: RegisterClipboardFormat('Preferred DropEffect'), device: null, aspect: 1, index: -1, medium: 1 }, { medium: 1, handle: wish, owner: null }, true), 'Moving is not possible here');
  // The mouse button went down in the window's thread; a drag has to see it too.
  AttachThreadInput(own, thread, true);
  try { check(SHDoDragDrop(null, data[0], null, COPY | MOVE, [0]), 'The drag failed'); } finally { AttachThreadInput(own, thread, false); }
} catch (e) {
  parentPort.postMessage(e.message);
} finally {
  for (const o of held.reverse()) method(o, 2, Release)();
  ids.forEach((id) => ILFree(id));
  OleUninitialize();
}
