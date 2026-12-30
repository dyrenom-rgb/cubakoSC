## Smaller recordings and Instant Replay clips

On supported NVIDIA cards, cubakoSC now prefers HEVC for new recordings and replays. The files stay in MP4 format with the same resolution, selected frame rate and audio settings.

Three short 1080p60 samples were about 11–19% smaller than H.264. HEVC is lossy. Results depend on the picture and how much it changes.

For players that need H.264, turn off **Prefer smaller HEVC recordings and replays** under **Settings > Recording**. Save any replay you want before changing this setting because it restarts the buffer. Other graphics cards and MP4 editor exports continue using H.264. Existing files stay as they are.

## Windows downloads

cubakoSC snips, records, replays and edits your screen in one free app, for **64-bit Windows 10 and 11 only**. To update, quit cubakoSC and run the new setup. Your captures and settings stay.

**Most people want `windows-x64-setup.exe`.** The portable exe runs without installing; the portable zip keeps its settings and captures in its own folder.

Windows may say "Windows protected your PC", because cubakoSC is not signed yet. Only continue if you downloaded it from this page: **More info**, then **Run anyway**. `SHA256SUMS.txt` has the codes to check a download against.

cubakoSC has no account and does not use the internet. Closing its window keeps it beside the clock; right-click the icon there and choose **Quit** to stop it.
