import { NAME, dialog, h } from './dom.js';

const steps = (...items) => h('ol', {}, items.map((i) => h('li', {}, i)));
const facts = (...pairs) => h('dl.facts', {}, pairs.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
const p = (text) => h('p', {}, text);

/** `keys` gives the current shortcut for snip, screen, record and replay, so the guide is never out of date. */
const TOPICS = (keys) => ({
  'Start here': [p(`${NAME} takes screenshots, records your screen, saves the last moments of a game, and edits the results. Everything you make lands in the Library.`),
    facts([keys.snip, 'Snip an area'], [keys.screen, 'Screenshot the screen the mouse is on'], [keys.record, 'Start or stop recording'], [keys.replay, 'Save the last moments (instant replay)']),
    p(`Closing the window keeps ${NAME} running next to the clock, so the shortcuts still work. To close it fully, right-click its icon there and choose Quit.`),
    p('Change any shortcut in File, Settings. Numpad keys work too, with Num Lock on.')],
  Screenshots: [steps(`Press ${keys.snip}, or Snip at the top.`, 'Drag over the part you want and let go. It is saved and copied straight away. To only copy, turn off saving under Settings, Storage.', 'Paste it anywhere with Ctrl + V, or click the message that appears to draw on it.'),
    p('With more than one monitor, the snip opens where your mouse is and goes along when you move to another. One screen takes all of that monitor, Both screens takes everything in one picture. Esc cancels.')],
  Recording: [steps('Choose what to record in the list beside Record: one screen, both, or one window.', `Press ${keys.record} or Record.`, 'Press the same again to stop. The recording appears in the Library.'),
    p('A small timer shows in a corner while you record. Rest the pointer on its square button for a moment, then click, to stop.'),
    p('Put it in another corner, move it anywhere or turn it off in File, Settings, On-screen indicators. It is never part of the video.'),
    p('Desktop sound and microphone can be switched on or off in File, Settings. They are recorded separately, so you can balance them later.')],
  'Instant replay': [steps('Switch on Instant replay at the top.', 'Choose how much to keep, up to 2 minutes, with the list or the slider.', `When something good happens, press ${keys.replay}. The last moments are saved.`),
    p('A small Replay sign shows while it is on, and Saving replay appears beside it when you save. Move both in File, Settings, On-screen indicators.'),
    p('It keeps watching your main screen and only saves when you ask.')],
  'The library': [p(`Drag a picture, video or sound from the Library into Discord, a chat, an email or any folder. The other side gets a copy, and yours stays in the Library. Projects only open in ${NAME}, so export them first.`),
    p(`To take files out of ${NAME} instead, switch on Move when dragged above the Library, then drop them in a folder. Websites and chats still get a copy.`),
    p('To handle several at once, tick the square at the corner of each, or hold Ctrl and click. Shift and click takes everything in between. Then rename, move or delete them together, or drag one of them to take them all.'),
    p('Or start in an empty place, beside or below the files, and drag a frame. It selects every file it touches. Hold Ctrl to add to what is selected.'),
    facts(['Ctrl + A', 'Select all'], ['Delete', 'Delete what is selected'], ['Esc', 'Select nothing']),
    p('Right-click a file for everything you can do with it, or an empty place to import or start a project. With several selected, the menu is for all of them.'),
    p('Drop videos, sounds, pictures, projects or a whole folder on the window to bring them in. They are copied, and the originals stay where they are. They show under Imported at the top, by the folder they came from, apart from what you captured. Dropped while you edit a video, videos and sounds also go on the timeline.'),
    p('What you delete goes to the Recycle Bin. What you move to another folder leaves the Library.')],
  'Editing a video': [steps('Click a video in the Library, or choose File, New project to start from several.', 'Drag the edges of a clip to shorten it. Move the playhead and press Split to cut it in two.', 'Click a piece and press Delete to take out only that piece. Everything else stays where it is.', 'Drag a clip to change the order. Add clips puts more on the end, or after the selected one.', 'Press Export when it looks right. Your original files are never changed.'),
    facts([keys.play, 'Play or pause'], [`${keys.playBack}, ${keys.playOn}`, 'Play backwards, play forwards. Press again for 2 and 3 times the speed'], [keys.split, 'Split what is selected at the playhead'], [`${keys.zoomOut}, ${keys.zoomIn}, ${keys.zoomAll}`, 'Timeline: zoom out, zoom in, show all of it'], [keys.addText, 'Add text'], [keys.remove, 'Delete what is selected'], [keys.rippleRemove, 'Delete it from every track and close the gap'], ['Left, Right', 'One frame. With Shift, one second'], [`${keys.undo}, ${keys.redo}`, 'Undo, redo'], ['Ctrl + wheel', 'Zoom the timeline'], ['Wheel on the picture', 'Zoom the picture']),
    p('Edits save by themselves. Find them again under File, Recent edits.'),
    p(`The cogwheel at the right of the timeline bar (${keys.controls}) has the settings for editing, and every shortcut to change.`)],
  'Right click': [p('Right-click a piece on the timeline to split, copy, cut, mute, arrange or delete it, and an empty place to add something. Right-click the picture to save the frame or show guides.'),
    p('In the picture editor, right-click a shape to duplicate it, bring it to the front or delete it, and the picture to copy or save it.')],
  'Copy and paste': [p(`Select anything on the timeline and press ${keys.copyPicked} to copy it or ${keys.cutPicked} to cut it. ${keys.paste} puts it at the playhead, also in another video or project.`),
    p('Or hold Alt and drag: the original stays and a copy moves with the mouse. This works on the timeline, and for texts and video layers on the picture too.'),
    p('A copied clip brings its sound. Copy one sound alone and it is pasted as an audio layer.')],
  'Cutting on the timeline': [p(`Split (${keys.split}) cuts only what is selected: a layer, a text, annotations, the picture, or one sound. With nothing selected it cuts the clip on every track. ${keys.splitAll} cuts everything there at any time. Every cut piece has its own colour.`),
    p('Picture, desktop sound and microphone are separate pieces. Delete takes out only the one you selected: delete a picture and its sound plays on over black, or over a video layer. When picture and sound are both gone a striped gap stays. Select it and press Delete to close it.'),
    p(`Ripple delete (${keys.rippleRemove}) takes the whole stretch out of every track, and what follows moves up, with the layers, texts and markers on top of it.`),
    p(`The Ripple switch (${keys.ripple}) is for trimming. On: dragging the edge of a picture trims the whole clip and closes up. Off: only the picture gets shorter, it leaves a gap and the sound plays on. Pull the edge back to restore it. The edge of a sound always trims only that sound.`),
    p('To select several pieces, hold Ctrl or Shift and click, or drag a frame from an empty place in the timeline. Drag one of the selected layers to move them all. The playhead only moves when you click or drag on the ruler, the bar with the times.'),
    p(`With Magnet on (${keys.magnet}), the playhead and what you drag catch on cuts, markers and ends. Switch it off to stop anywhere.`),
    p('Arrange puts a video layer or a text in front of others or behind them. Texts always show above videos, and the main video is always at the back.'),
    facts([keys.selectAll, 'Select everything'], [`${keys.forward}, ${keys.backward}`, 'Bring forward, send backward'], [`${keys.toFront}, ${keys.toBack}`, 'Bring to front, send to back'], [`${keys.earlier}, ${keys.later}`, 'Move a layer by one frame, or a clip past its neighbour'])],
  'Drawing on a picture': [steps('Click a picture in the Library, then pick Arrow, Shapes, Annotate, Text or Blur and draw.', 'Shapes has rectangles, ovals, lines, triangles, stars, a speech bubble and more, as an outline or filled. Hold Shift for a circle, a square or a straight line. Type a width and height for an exact size.', 'Annotate has a brush for drawing freely, and an eraser that takes away the strokes, shapes and arrows it touches.', 'Text can have another font, an outline, a shadow and a background, each with its own colour. Double-click a text to change its words.', 'What you just drew stays selected. Set its thickness, scale and rotation with the sliders, or drag its corners to scale it and the round handle to turn it. Hold Shift to turn in steps of 15 degrees.', 'Boxes and blurs also stretch from their sides. Use Select to pick up anything again.'),
    p('For text, thickness makes the letters heavier. For a blur it is the strength.'),
    p('Copy or drag takes the picture as it looks now. Click it to copy, or drag it straight into a chat, a folder or a web page. Save as PNG makes a new file; the arrow beside it changes to JPG, for dragging too.')],
  Colours: [p('Click one of the six colours, or the last tile for any other: drag on the wheel, set the brightness, or type a hex code such as FF5A3C.'), p('Keep adds the colour to the swatches for next time, up to 12. Choose it again and press Remove to drop it.')],
  'How saving works': [p(`Your videos and pictures are never changed. ${NAME} writes down what you did, such as cuts, text and annotations, in a small separate file, and saves it half a second after each change, when you leave the editor and when ${NAME} closes.`),
    p(`Opening a video again brings its edit back. A project is the same kind of file with its own name, in the Projects folder. File, Show projects folder opens it, and Settings, Storage moves it elsewhere. It points to your videos and does not contain them, so keep the videos.`),
    p(`${keys.save} saves at once. Save as project (${keys.saveProject}) keeps a copy that later changes do not touch. Only Export makes a new video.`),
    p('While you edit, a copy is also kept every 10 minutes when something changed. Versions, at the top of the editor, lists them. Choose one to go back; how the edit was before is kept too. Set the time to 5, 10, 15, 30 or 60 minutes, or off, with the cogwheel on the timeline bar. The newest 30 copies of each edit stay, in the Autosaves folder inside the Projects folder.')],
  'In, out and markers': [p(`Press ${keys.setIn} where the export should start and ${keys.setOut} where it should end. The rest of the timeline turns pale and is left out. Drag the two brackets on the ruler to adjust them, or press Clear.`),
    p(`${keys.marker} marks a moment, also while playing. Click a marker to write a comment, drag it to move it, and press ${keys.markerBack} or ${keys.markerOn} to jump between markers. Markers and comments never show in the export.`)],
  'Mute and clean sound': [p(`Select a clip, a layer or a piece of sound and press Mute (${keys.mute}). Switches at the left of the timeline mute a whole row. What is muted is not in the export.`),
    p('In the Sound tab, under Clean, Remove background noise takes out steady noise such as a fan, hum or hiss. It learns the noise from the quietest half second, so leave a short pause when you record. Start with Light: Strong can make a voice sound thin.'),
    p('Voice only knows what a voice sounds like and turns down the rest, also keyboard and mouse clicks. Use it on the Microphone row. It takes music and game sound out as well.'),
    p('Enhance voice removes rumble, makes speech clearer and brings it to an even loudness. Select the Microphone row rather than the whole clip to leave the Desktop sound alone.')],
  'If a video does not play': [p(`Some videos from phones or other programs do not play on every PC. ${NAME} then makes a copy for the preview by itself and tells you so. The original is not changed, and the export is made from it.`),
    p(`If videos stay black or freeze, open Settings, Playback, turn off the graphics card for playing videos, then quit ${NAME} from its icon near the clock and start it again.`)],
  'Guides and snapping': [p(`Guides, above the picture, shows a grid (${keys.grid}), safe zones (${keys.safe}) and centre lines (${keys.centre}). They are never in the export. For tall video the safe zone leaves out the parts that phone apps usually cover.`),
    p('Text and video layers catch on the middle, the edges and the guides that show. A red line says what they caught on. Hold Ctrl to move freely.')],
  'Editing shortcuts': [p('Every editing key can be changed: open Settings, Editing shortcuts. Click a key and press the new one.')],
  'Crop and ratio': [p('Pick Crop in the tools panel. Choose a ratio, then drag the box on the picture to choose what stays in view.'),
    p('Crop to fill cuts away what does not fit. Fit with bars keeps the whole picture and adds black bars.')],
  'Layers and sound': [p('The timeline is a stack. What is higher covers what is below it.'),
    steps('Press + Add layer at the left of the timeline and choose Video or Image.', 'Drag the layer on the picture to place it, and its corner to resize it.', 'Drag its bar in the timeline to choose when it appears, and the ends of the bar to trim it. Images can also be added as clips in a project or on the main timeline.'),
    p('For music or a voice-over, press + Add layer and choose Audio. Drag its bar to move it, drag the ends to trim it, press ' + keys.split + ' to split it, and set its volume and fades in the Sound tool.'),
    p('Desktop is what you hear from the PC. It and Microphone have their own rows. The switches silence a whole row. Click one piece of sound to change only that piece, in Sound. Delete silences it.'),
    p('The bars at the right of the timeline show how loud it is while it plays, left and right, in decibels. The number is the loudest moment; click it to start again. If it goes above 0, lower a volume.')],
  'Export and frames': [p('Export saves the whole timeline as an MP4 video or a GIF.'),
    p(`Save to decides where exports go: your ${NAME} folder, a folder you choose, or a question each time.`),
    p('Export frame saves the picture at the playhead as a PNG, with its crop, layers, text and annotations. Move the playhead first; Left and Right go one frame at a time.')],
  'Moving the tools panel': [p('Drag the bar at the top of the tools panel. Let go near the left, right, top or bottom to place it there, or anywhere else to let it float. Drag the corner of a floating panel to size it. Double-click the bar to put it back on the right.'), p('The button on the bar does the same without dragging. The video and the picture editor each remember their own place.')],
  'Panel sizes': [p('Drag the inner edge of the tools panel, the top edge of the timeline, or the line under a row\u2019s name at the left of the timeline. Rows of the same kind share one height. Double-click an edge to reset it.')],
  Text: [steps('Press + Add layer and choose Text, or press ' + keys.addText + '.', 'Type in the Text tab. Click the font to see them all, or type to search. The font you pick is kept for the next text, also in another video.', 'Outline, Shadow and Background each have a switch, a colour and an amount.', 'Drag the text on the picture to place it. Drag its bar in the timeline to choose when it shows.')],
  Annotate: [p('Pick Arrow, Shapes, Annotate or Blur from the tools panel, just like in the picture editor. Use Select to pick up, move, scale or rotate anything you drew.'),
    steps('Arrow drags from tail to point. Shapes adds rectangles, ovals, lines, triangles, stars, speech bubbles and more, as an outline or filled. Hold Shift for circles, squares or straight lines.', 'Annotate has a Brush for drawing freely and an Eraser that takes away strokes, shapes and arrows it touches. The ring shows the size: hold Shift and turn the wheel to change it.', 'Blur hides a moving region of the video. Set its strength, size and rotation, and drag its bar in the timeline to choose when it shows.')],
});

export function openGuide(keys) {
  const topics = TOPICS(keys), names = Object.keys(topics);
  const page = h('article.guide-page', { tabIndex: 0 });
  const list = h('nav.guide-list', { 'aria-label': 'Topics' }, names.map((n) => h('button', { onclick: () => show(n) }, n)));
  const show = (name) => {
    page.replaceChildren(h('h3', {}, name), ...topics[name]);
    page.scrollTop = 0;
    for (const b of list.children) b.setAttribute('aria-pressed', String(b.textContent === name));
  };
  const d = dialog('Guide', h('div.guide', {}, list, page), [h('button.primary', { onclick: () => d.close() }, 'Close')]);
  d.classList.add('wide-dialog');
  show(names[0]);
}
