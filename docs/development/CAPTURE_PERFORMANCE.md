# Capture and Instant Replay audit

Tested the 0.5.0 development tree on Windows with an RTX 5060 Ti, NVIDIA H.264 encoding,
and a 1920 × 1080 desktop. The profile used an isolated Electron library and a synthetic microphone.
The desktop was lightly loaded. Games, sustained disk contention and other GPU vendors remain untested.

## Capture pacing

The original FFmpeg process waited for audio while it was also responsible for collecting pictures.
Holding PCM for 300 ms and then sending the backlog produced a 233 ms gap in video timestamps
and 54.1 fps in the regression test. Increasing the FFmpeg input queue did not resolve the stall.

With a separate audio muxer, three runs measured 59.46 to 59.82 fps. All three had a longest gap
of 33.3 ms. A separate 500 ms delay run measured 59.66 fps with a 33.3 ms maximum gap.
The muxer copies H.264 without encoding again. It increased the combined FFmpeg
working set in short two-track runs from about 96 to 114 MiB. The queue is bounded, so a long
block in the main process or sustained overload can still interrupt capture.

Run `node tests/capture-pacing.js` alone. It uses real screen pixels in memory and synthetic PCM.
It measures presentation timestamps, not how many distinct pictures a game draws.
Run `node tests/e2e.js capture` separately for flash and beep sync, reconnects and multi-monitor recording.
Run `node tests/e2e.js signs` to check simultaneous 30 fps replay and 60 fps recording.

## Instant Replay

Replay captures and encodes the main monitor continuously while enabled. A manual recording adds
another capture session. With sound enabled, both sessions receive samples from the same hidden
audio window. Each session has its own encoder and audio muxer.

| Mode | CPU, share of 16 logical processors | Private memory | NVIDIA encoder | GPU board power |
| --- | ---: | ---: | ---: | ---: |
| Replay off | ~0% | 252 MiB | 0% | 12.7 W |
| 60 fps | 0.30% | 675 MiB | 32.6% | 15.2 W |
| 30 fps | 0.39% | 705 MiB | 18.0% | 13.7 W |

These are short sequential samples in one app session, with desktop audio and a simulated mic.
CPU uses the change in process CPU time divided by elapsed time and logical processor count.
Memory sums private bytes for Electron and its FFmpeg children. GPU figures average ten
device-wide NVIDIA samples after warmup. Encoder utilization and overall GPU utilization are
different counters. The latter averaged 6.3% at 60 fps. Board power includes other GPU clients.
The samples did not fill the 60-second history or establish a long-term memory trend.

In a separate session with both sound sources disabled, 60 fps replay used 532 MiB private
memory and 31.1% encoder utilization. At 30 fps it used 520 MiB and 13.4% encoder utilization.
Disabling sound skips the hidden audio window and muxer, but leaves the video encoder running.

For lower encoder load, enable **Settings > Recording > Limit instant replay to 30 fps**.
The switch defaults off to preserve existing recording preferences. Changing it restarts replay
and clears its current history. Save any wanted replay first. For less buffered video, shorten
the replay length. At 24 Mbps, 60 seconds of video alone is about 180 MB. Actual size varies
with motion and image content. Turning replay off stops background capture when no recording is running.
