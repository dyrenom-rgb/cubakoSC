# cubakoSC

cubakoSC snips, records, replays and edits your screen in one app. Free, and for
**Windows only**.

![The cubakoSC library, with recordings and screenshots](docs/images/library.png)

cubakoSC takes screenshots, records your screen, saves the last moments of a game after they happen, and edits the
results. You do not need an account, and nothing leaves your PC.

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
Get-FileHash .\cubakoSC-v0.1.0-windows-x64-setup.exe
```

## What it does

**Capture**
- Snip an area, or take the whole screen at once. It is copied straight away, ready to paste.
- Record one screen, all screens or one window, with desktop sound and microphone on separate tracks.
- Instant replay: switch it on, and save the last 5 seconds to 2 minutes after something happens.

**Edit videos**
- Cut, join and reorder clips on a timeline, with video, audio and text layers on top.
- Draw on the video with Annotate, and mark moments with comments.
- Mute or fade any piece of sound, remove background noise and make a voice clearer.
- Crop to 16:9, 9:16, 1:1 and more, then export an MP4, a GIF or a single frame.

![The video editor, with text, a drawing and a second video on the timeline](docs/images/video-editor.png)

**Edit pictures**
- Arrows, boxes, text, blur and crop. Everything can be moved, scaled, turned and recoloured afterwards.

![The picture editor, with an arrow, a box and text](docs/images/picture-editor.png)

**Keep it together**
- Everything lands in the Library. Drag files from there into Discord, a website or a folder.
- Select several to rename, move or delete them in one go.

![Two videos selected in the library](docs/images/library-select.png)

Light and dark appearance:

![The library in dark appearance](docs/images/library-dark.png)

## Start here

| Shortcut | What it does |
|---|---|
| Alt + Shift + S | Snip an area of the main screen |
| Alt + Shift + A | Screenshot the whole main screen |
| Alt + Shift + R | Start or stop recording |
| Alt + Shift + X | Save the last moments, when instant replay is on |

Every shortcut can be changed in **File, Settings**. Press **F1** in cubakoSC for the full guide.

Videos are saved in `Videos\cubakoSC` and screenshots in `Videos\cubakoSC\Screenshots`. The originals are never changed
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

- This is the first release. Please report problems on the [Issues page](../../issues).
- Snips and instant replay use the main screen only.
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
