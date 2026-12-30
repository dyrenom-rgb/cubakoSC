# Changes

Versions follow [Semantic Versioning](https://semver.org). While the first number is 0, anything may still change.

## 0.5.2

- Recordings and Instant Replay prefer HEVC on supported NVIDIA graphics cards to reduce file size.
- Turn off **Prefer smaller HEVC recordings and replays** in Settings > Recording for H.264 compatibility. MP4 editor exports still use H.264.

## 0.5.1

- Video encoding continues during short interruptions in audio delivery.
- Under Settings > Recording, you can limit Instant Replay to 30 fps while recording at 60 fps. The limit starts off.

## 0.5.0

- Add images to video timelines, trim their duration and position them over the picture.
- Blur parts of a video and adjust where and when the blur appears.

## 0.4.0

- Copy, cut and paste anything on the timeline: clips, sounds, video and audio layers, texts and annotations. It can be pasted in another video too.
- Hold Alt and drag to make a copy, on the timeline and on the picture. To move without snapping, now hold Ctrl.
- Texts and annotations can be split, and annotations can be more than one layer.
- Outline, shadow and background each have a switch.
- Search the font list by typing. The font you picked last is kept for the next text, in every video and picture.
- Texts no longer fade or rise. They appear and disappear at once, also in edits made before.
- The version shows under the name of the app.

## 0.3.1

- Q and E go faster each time you press them: 1, 2 and 3 times the speed, backwards and forwards. The picture shows the speed. W plays or pauses.

## 0.3.0

- Split cuts only what is selected: a video layer, the picture or one sound. With nothing selected, or with Ctrl+K, it cuts every track.
- New editing shortcuts: Z and X zoom the timeline out and in, C shows all of it, Q plays backwards, E plays forwards, and Space is ripple delete. The eraser moved to Shift+E. Shortcuts you changed yourself stay as they are.
- The playhead stays where it is when you click or trim a piece. It moves on the ruler.
- Magnet makes the playhead and what you drag catch on cuts, and can be switched off.
- Every cut piece and layer has its own colour.
- Volume moves in steps of 1%, and the waveform grows and shrinks with it.
- Clean is now part of the Sound tab.
- A cogwheel on the timeline bar opens the settings and shortcuts for editing.
- Files, projects and folders can be dropped on the window. They show under Imported, by the folder they came from.
- A copy of the edit is kept every 5, 10, 15, 30 or 60 minutes, to go back to under Versions.

## 0.2.1

- Fixed the error "Object has been destroyed", which came up when Windows closed the replay or recording sign while the app was running. The sign now comes back by itself.

## 0.2.0

- Sound in recordings holds together when the PC is busy. It waits in a queue instead of being replaced by silence. Holes in older recordings cannot be repaired.
- Desktop sound is recorded in stereo, exactly as it plays. It used to go through noise removal and automatic volume meant for calls.
- The Clean tab has Voice only, which keeps speech and turns down keyboard, clicks and other noise.
- Delete in the timeline takes out only the selected piece. Delete a picture and its desktop and microphone sound stay in place. Ripple delete takes out the whole stretch and closes the gap.
- Trim one track by itself, or switch Ripple on to trim the whole clip and close up.
- Select several pieces with Ctrl and click or by dragging a frame, and move them together.
- Arrange brings video layers and texts forward or sends them to the back, also with keys.
- Drag a frame in the Library to select files.
- The picture editor has one button to copy the edited picture or drag it into another program, and one to save it as PNG or JPG.
- The library shows pictures the way you edited them. The original files stay as they were.
- Projects are kept in a folder of their own, Projects, which you can open from the File menu and move under Settings, Storage. Projects you already have stay where they are and still open.
- Right-click menus in the library, on the timeline, on the video and in the picture editor.
- The pointer in a snip is large and white with a black edge, and the screen behind it is darker.
- Shapes take the place of Box: rectangles, ovals, circles, lines, triangles, stars, a speech bubble and more, as an outline or filled, in the picture editor and in the Annotate tab for videos. Lines start thinner.
- The picture editor has Annotate, with a brush and an eraser, as the video editor does.
- Text in both editors can have an outline, a shadow and a background, each with its own colour and amount. Words and font can be changed afterwards in pictures too.
- Choosing a colour is simpler: six colours in a row and one tile for any other.
- The tools panel can sit on the left, right, top or bottom, or float over the picture. Drag its bar.

## 0.1.1

- Snips work on every monitor. They open on the one the mouse is on and follow it to another.
- Take one screen or both in one picture. The ratio buttons on the snip bar are gone; pictures can still be cropped to a ratio in the editor.
- The instant screenshot takes the monitor the mouse is on, instead of always the main one.

## 0.1.0

First public release, for 64-bit Windows 10 and 11.

- Snip an area or take the whole main screen.
- Record a screen, all screens or a window, with desktop sound and microphone on separate tracks.
- Instant replay of the last 5 seconds to 2 minutes.
- Video editor with clips, video and audio layers, text, annotations, markers, noise removal and export to MP4 or GIF.
- Picture editor with crop, arrows, boxes, text and blur.
- Library with drag and drop, and renaming, moving and deleting several files at once.
