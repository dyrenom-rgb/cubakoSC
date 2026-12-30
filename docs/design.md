# cubakoSC design

**Goal:** capture, replay and edit without opening another program. Edits never change the original file.

**Approach:** Electron for the windows, editors and desktop sound; FFmpeg for capture, encoding and export.
A fully native app would be smaller, but the editors would take far longer to build. The browser's own
recorder was ruled out because it cannot keep a clean rolling replay at full quality.

- **Capture** (`src/main/recorder.js`, `capture.js`): a recording and the replay buffer are separate
  sessions that can run together. Windows ends captures on display changes, admin prompts and lock
  screens, so a session reconnects and the pieces are joined when saved. With sound enabled, one FFmpeg
  process encodes video and a second copies it into MPEG-TS with AAC audio. A bounded stream between
  them lets video continue while late audio catches up. Silent capture uses one process.
  Compact capture prefers HEVC after a successful NVIDIA hardware probe. Other encoders, manual
  compatibility mode and editor MP4 exports use H.264. A session keeps the same codec after the
  first packet so its pieces can be joined without re-encoding. Changing the preference restarts
  replay and applies to the next manual recording.
- **Replay** lives in memory only, cut at keyframes, once a second. At 24 Mbps, two minutes of video
  take about 360 MB before audio, container overhead and application memory. The optional 30 fps limit
  applies only to replay. The length setting controls how much encoded history stays in memory.
- **Sound** (`src/ui/audio.js`): Desktop and mic are separate tracks. `AudioFeed` holds them to the video's clock.
- **Library** (`src/main/library.js`): the folder is the source of truth. Timelines are kept by file name in
  the app's data folder.
- **Recording pill**: sits on a screen that is not being recorded when there is one, tucks into the top edge, and is
  left out of captures.
- **Loudness**: track volume x clip volume x fades. `clipGain` drives the preview; the export uses the same values.
- **Editor**: a timeline is an ordered list of `{ name, start, end }`; a crop belongs to a source file, so
  every piece cut from it shares the framing. `src/shared/geometry.js` serves both preview and export.
- **Unfinished recordings** stay in the data folder and are filed on the next start after a crash.

- **Sources**: any screen, all screens side by side (desktop duplication), or one window (Windows Graphics
  Capture). `src/main/screens.js` asks DXGI which output is which. Areas can be
  screenshotted, not recorded; crop a recording in the editor instead.

**Limits:** instant replay uses the main monitor only. No captions, transitions, webcam or streaming.

## Interface

After Dieter Rams: as little design as possible, and every element explains itself.

- Square corners, one typeface (Arial), two weights, neutral greys. No shadows, gradients or decoration.
- Black marks what is chosen or primary. Orange is only used for recording: the dot, the live Stop key, the timer.
- On-screen indicators are small, turn faint after three seconds, let clicks through and stay out of recordings. The user decides where they sit.
- Words on controls. Snip, Record and Settings add an icon; icons stand alone only for play, back and the drawing tools.
- The header is a strip of full-height keys: the File menu at the left, capture at the right, each with its shortcut underneath.
- The timeline is a stack: annotations, text, video layers, video, then one row per sound track. What is higher covers what is lower. Faders share one column and mark 100%.
- Colours are `light-dark()` pairs at the top of `style.css`; `frame()` in `main.js` repeats three of them for the title bar.

## Editing

- A timeline is plain data (`newEdit` in `src/shared/geometry.js`). A video's timeline is saved in the app's data; a
  project (`.cubakosc`) is the same data as a file in the library. `upgradeEdit` opens timelines from older versions.
- The preview (`src/ui/compose.js`, canvas) and the export (`exportArgs` in `src/main/ffmpeg.js`) draw from the same
  numbers. Text and annotations (`paint` in the code) are drawn once by the canvas code and handed to FFmpeg as pictures, so fonts match exactly.
  `node tests/e2e.js layers` compares the two frame by frame; run it after changing either.
