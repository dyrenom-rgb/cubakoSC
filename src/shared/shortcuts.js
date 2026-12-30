// Everything in the editors that a key can do. `in` says where: the video editor, the picture editor, or both.
// Settings keep only the keys the user changed; '' means no key.

const V = 'video', P = 'image', B = 'both';
const list = [
  ['Everywhere', B, [['undo', 'Undo', 'Ctrl+Z'], ['redo', 'Redo', 'Ctrl+Y'], ['remove', 'Delete what is selected', 'Delete']]],
  ['Playing and moving', V, [['play', 'Play or pause', 'W'], ['playBack', 'Play backwards, again for 2\u00d7 and 3\u00d7', 'Q'], ['playOn', 'Play forwards, again for 2\u00d7 and 3\u00d7', 'E'], ['frameBack', 'One frame back', 'Left'], ['frameOn', 'One frame on', 'Right'],
    ['secondBack', 'One second back', 'Shift+Left'], ['secondOn', 'One second on', 'Shift+Right'], ['start', 'Go to the start', 'Home'], ['end', 'Go to the end', 'End'],
    ['cutBack', 'Previous cut', 'Up'], ['cutOn', 'Next cut', 'Down'], ['zoomOut', 'Zoom the timeline out', 'Z'], ['zoomIn', 'Zoom the timeline in', 'X'], ['zoomAll', 'Show the whole timeline', 'C']]],
  ['Timeline', V, [['split', 'Split what is selected at the playhead', 'S'], ['splitAll', 'Split every track', 'Ctrl+K'], ['rippleRemove', 'Ripple delete', 'Space'], ['ripple', 'Ripple trimming on or off', 'R'], ['magnet', 'Magnet on or off', 'Shift+S'], ['copyPicked', 'Copy what is selected', 'Ctrl+C'], ['cutPicked', 'Cut what is selected', 'Ctrl+X'], ['paste', 'Paste at the playhead', 'Ctrl+V'], ['selectAll', 'Select everything', 'Ctrl+A'],
    ['toFront', 'Bring to front', 'Ctrl+Shift+]'], ['forward', 'Bring forward', 'Ctrl+]'], ['backward', 'Send backward', 'Ctrl+['], ['toBack', 'Send to back', 'Ctrl+Shift+['],
    ['earlier', 'Move what is selected earlier', 'Alt+Left'], ['later', 'Move what is selected later', 'Alt+Right'],
    ['setIn', 'Set the in point', 'I'], ['setOut', 'Set the out point', 'O'], ['clearInOut', 'Clear in and out', 'Shift+X'],
    ['marker', 'Add a marker', 'M'], ['markerBack', 'Previous marker', 'Shift+Up'], ['markerOn', 'Next marker', 'Shift+Down'],
    ['addClips', 'Add clips', 'Ctrl+I'], ['addVideo', 'Add a video layer', 'Shift+V'], ['addAudio', 'Add an audio layer', 'Shift+A'], ['addText', 'Add text', 'T'],
    ['mute', 'Mute what is selected', 'Shift+M'], ['mutePc', 'Desktop sound on or off', ''], ['muteMic', 'Microphone on or off', '']]],
  ['Tools', V, [['tabFrame', 'Crop', '1'], ['select', 'Select', 'V'], ['arrow', 'Arrow', 'A'], ['shape', 'Shapes', 'U'], ['tabPaint', 'Annotate', '3'], ['brush', 'Brush', 'B'], ['eraser', 'Eraser', 'Shift+E'], ['tabText', 'Text', '2'], ['blur', 'Blur', 'Shift+B'], ['tabSound', 'Sound', '4'], ['thinner', 'Thinner', '['], ['thicker', 'Thicker', ']']]],
  ['Guides', V, [['grid', 'Grid', 'G'], ['safe', 'Safe zones', 'Shift+G'], ['centre', 'Centre lines', 'Shift+C'], ['snap', 'Snapping', 'N']]],
  ['Saving and exporting', V, [['save', 'Save now', 'Ctrl+S'], ['saveProject', 'Save a copy as a project', 'Ctrl+Shift+S'], ['export', 'Export', 'Ctrl+E'], ['exportFrame', 'Export the frame', 'Ctrl+Shift+E'], ['controls', 'Editing settings and shortcuts', 'Ctrl+,']]],
  ['Pictures', P, [['toolCrop', 'Crop', 'C'], ['toolMove', 'Select', 'V'], ['toolArrow', 'Arrow', 'A'], ['toolBox', 'Shapes', 'R'], ['toolPaint', 'Brush', 'D'], ['toolErase', 'Eraser', 'E'], ['toolText', 'Text', 'T'], ['toolBlur', 'Blur', 'B'],
    ['lineThinner', 'Thinner', '['], ['lineThicker', 'Thicker', ']'], ['smaller', 'Smaller', '-'], ['larger', 'Larger', '='], ['turnLeft', 'Rotate left', ','], ['turnRight', 'Rotate right', '.'], ['copy', 'Copy the picture', 'Ctrl+C'], ['savePng', 'Save as PNG', 'Ctrl+S'], ['saveJpg', 'Save as JPG', 'Ctrl+Shift+S']]],
];
export const GROUPS = list.map(([title, where, items]) => ({ title, where, items: items.map(([id, label, key]) => ({ id, label, key, where })) }));
export const ACTIONS = Object.fromEntries(GROUPS.flatMap((g) => g.items).map((a) => [a.id, a]));
/** Keys the window itself uses. */
export const TAKEN = { 'Ctrl+N': 'New project', 'Ctrl+O': 'Open project', F1: 'the guide' };

const meet = (a, b) => a === B || b === B || a === b;
/** The key of an action: the user's own, or else the usual one unless the user gave that to something else in the same editor. */
export const keyOf = (id, own = {}) => own[id] ?? (Object.keys(own).some((x) => x !== id && own[x] === ACTIONS[id].key && ACTIONS[x] && meet(ACTIONS[x].where, ACTIONS[id].where)) ? '' : ACTIONS[id].key);
/** The action a key belongs to in one editor, or null. */
export const actionFor = (combo, where, own = {}) => (combo ? Object.values(ACTIONS).find((a) => meet(a.where, where) && keyOf(a.id, own) === combo) ?? null : null);

const CODES = { Space: 'Space', ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert', Delete: 'Delete', Backspace: 'Backspace', Enter: 'Enter',
  BracketLeft: '[', BracketRight: ']', Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", Backquote: '`', Minus: '-', Equal: '=', Backslash: '\\',
  NumpadDecimal: 'Num .', NumpadAdd: 'Num +', NumpadSubtract: 'Num -', NumpadMultiply: 'Num *', NumpadDivide: 'Num /', NumpadEnter: 'Num Enter' };
/** A key press as text, such as "Ctrl+Shift+E", or null for a modifier alone. */
export function comboOf(e) {
  const key = /^[a-z]$/i.test(e.key) ? e.key.toUpperCase() : /^Digit\d$/.test(e.code) ? e.code[5] : /^Numpad\d$/.test(e.code) ? `Num ${e.code[6]}` : /^F\d+$/.test(e.code) ? e.code : CODES[e.code];
  return key ? [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+') : null;
}
