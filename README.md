# cubakoSC

cubakoSC snips, records, replays and edits your screen in one app. Free, and for
**Windows only**.

**Think Windows screen capture, amplified.** Same idea, louder, and with opinions.

![The cubakoSC library, with recordings and screenshots](docs/images/library.png)

cubakoSC takes screenshots, records your screen, saves the last moments of a game after they happen, and edits the
results. You do not need an account, and nothing leaves your PC.

Windows can already take a screenshot. Cute. Here is the amplified version:

- **Snip** something and paste it before anyone asks "can you send me that?"
- **Record** a screen, all of them, or just the one window you want people to see.
- **Replay** up to the last 2 minutes, for when the best thing ever happened and you weren't recording. Obviously.
  (Leave instant replay on. It can't read minds.)
- **Edit** it right there. No second program, no "I'll cut it later" lies.

It has its own shortcuts, so the Windows ones keep working. No hard feelings.

<sub>cubakoSC is a separate app that you install. It is not made by, or connected to, Microsoft.</sub>

## Download

Get the newest version from the [Releases page](../../releases/latest).

| File | Choose it when |
|---|---|
| **…-windows-x64-setup.exe** | You want a normal installation, with a Start menu shortcut and an uninstaller. Recommended. |
| **…-windows-x64-portable.exe** | You want one file that runs without installing. |
| **…-windows-x64-portable.zip** | You want a folder that keeps its own settings and captures, for example on a USB stick. |

It needs 64-bit Windows 10 or 11 on an Intel or AMD processor, about 1 GB of free memory while recording, and room for
your videos. There is no version for Mac, Linux or phones.

**Windows may say "Windows protected your PC".** It does this for new apps without a paid signing certificate, which
cubakoSC does not have yet. Only continue if you downloaded the file from this page: press **More info**, then
**Run anyway**. Each release has a list of SHA-256 codes, `SHA256SUMS.txt`, so you can check that yours is the original:

```powershell
Get-FileHash .\cubakoSC-v0.4.0-windows-x64-setup.exe
```

## See it work

The desktop, game and chat in these clips are made up. The parts that belong to cubakoSC are the real app.

### Snip and paste

Press **Alt + Shift + S**, drag over what you need and let go. It is copied at once, so you can paste it straight into a
chat, an email or a document. A file is saved too, unless you turn that off.

![Dragging over part of a map, then pasting the picture into a chat](docs/images/snip.gif)

### Record your screen

Press **Alt + Shift + R** to start, and again to stop. Record one screen, all screens or a single window. A small sign
shows the time, and desktop sound and microphone are kept on separate tracks.

![Recording a game, with a small timer in the corner, until the recording is saved](docs/images/record.gif)

### Save what just happened

Switch on **instant replay** and carry on. When something good happens, press **Alt + Shift + X** and cubakoSC saves the
moments before it: from the last 5 seconds up to the last 2 minutes.

![A new best score in a game, saved with a shortcut after it happened](docs/images/replay.gif)

### Edit it in the same app

Click the notice, or open the video from the Library. Cut out the dull parts, add text, circle what matters and export.

![Cutting a clip, adding text, drawing a circle and exporting the video](docs/images/edit.gif)

### Drag it anywhere

Drag a video or picture out of the Library and drop it into Discord, a website, a folder or another program. They get a
copy, and your original stays where it is. Drag a frame around several files to take them all.

![Dragging a video from the library into a chat](docs/images/drag.gif)

## More you can do

**Videos**
- Cut picture, desktop sound and microphone separately. Delete one and the others stay, or ripple delete and trim to close the gap.
- Join and reorder clips, and lay video, pictures, sound and text on top of each other.
- Mute or fade any piece of sound, remove background noise, keep only the voice and make it clearer.
- Crop to 16:9, 9:16, 1:1 and more, with guides that show where phone apps cover the picture.
- Export an MP4, a GIF or a single frame.

![The video editor, with text, a drawing and a second video on the timeline](docs/images/video-editor.png)

**Pictures**
- Add arrows, shapes, brush strokes, text and blur, and crop. Text can have an outline, a shadow and a background. Everything can be moved, scaled, turned and recoloured afterwards.
- Drag the finished picture straight into a chat, a folder or a web page, or click to copy it.
- The library shows your pictures the way you edited them. The originals stay as they were.

![The picture editor, with an arrow, a box and text](docs/images/picture-editor.png)

**Your way of working**
- Drop videos, sounds, projects or folders in. They stay apart from your captures.
- Go back to an earlier copy of an edit, kept every few minutes.
- Change every shortcut, including to the number pad.
- Put the recording and replay signs wherever they are least in the way.
- Copy snips without saving a file, if you only ever paste them.
- Select several files to rename, move, delete or drag them together.
- Use it light or dark.

![The library in dark appearance](docs/images/library-dark.png)

## Start here

| Shortcut | What it does |
|---|---|
| Alt + Shift + S | Snip an area of the screen your mouse is on |
| Alt + Shift + A | Screenshot the whole screen your mouse is on |
| Alt + Shift + R | Start or stop recording |
| Alt + Shift + X | Save the last moments, when instant replay is on |

Every shortcut can be changed in **File, Settings**. Press **F1** in cubakoSC for the full guide.

Videos are saved in `Videos\cubakoSC`, screenshots in `Videos\cubakoSC\Screenshots` and projects in `Videos\cubakoSC\Projects`. The originals are never changed
by editing; only Export makes a new file.

## Privacy and safety

- **No internet.** cubakoSC has no account, ads, tracking or updates that download by themselves. Requests to the
  internet are blocked inside the app.
- **No administrator rights.** It installs for you only.
- **You decide what runs.** Closing the window keeps cubakoSC beside the clock so the shortcuts still work. Right-click
  its icon there and choose **Quit** to stop it completely. Instant replay, the microphone and starting with Windows are
  off until you switch them on.
- **Nothing is hidden.** A sign on the screen shows when it records or keeps a replay, unless you turn that sign off.
  All of the source code is on this page. See also the [privacy page](docs/legal/PRIVACY_POLICY.md).
- Files that you delete go to the Recycle Bin.

Only record people, calls and videos when you are allowed to.

## Good to know

- This is an early version. Please report problems on the [Issues page](../../issues).
- Instant replay uses the main screen only. Snips work on every screen.
- It has been tested on Windows 10 with an NVIDIA card. Windows 11, and AMD and Intel cards, should work but are not
  tested yet. Without a usable card it records with the processor.

## When something does not work

| Problem | Try this |
|---|---|
| A video stays black | Turn off playing videos with the graphics card in **Settings, Playback**. |
| A shortcut does nothing | Another program may use it. Choose another in **Settings**. |
| The library looks empty | The drive with your folder may be unplugged. cubakoSC shows the standard folder until it is back. |

Still stuck? Open an [issue](../../issues). To report a security problem, see [SECURITY.md](SECURITY.md).

To remove cubakoSC, use **Settings, Apps** in Windows. Your videos and pictures stay.

## Build it yourself

You need Windows, [Node.js](https://nodejs.org) 24 or newer and Git.

```
npm install
npm run vendor      get the FFmpeg that cubakoSC uses, about 200 MB
npm start           run it
npm test            quick tests
npm run test:e2e    drive the real app; this uses your screen and mouse for a few minutes
npm run dist        make the downloads in dist/latest
```

How it is put together is described in [docs/design.md](docs/design.md). To help, read [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Made by **dyrenom**. Copyright © 2026 dyrenom.

cubakoSC is free to use, share and change under the [MIT License](LICENSE). It comes without warranty.
It uses FFmpeg, a separate program under the GNU GPL version 3, and other open-source work; see
[THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt). The name is covered by a short
[note about names](docs/legal/TRADEMARK_POLICY.md).
