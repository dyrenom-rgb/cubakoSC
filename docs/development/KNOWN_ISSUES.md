# Known issues

| Weight | Issue |
|---|---|
| Medium | Releases are not signed, so Windows may warn on first start |
| Medium | Not tested on Windows 11, on AMD or Intel graphics cards, or on Windows for ARM |
| Low | Snips and instant replay use the main screen only |
| Low | About 1 GB of memory is in use while recording |
| Low | Text gets small on screens with less room than 1200 x 680 after scaling, because the window shrinks to fit |
| Low | Screen readers: every control has a name, but no full session with a screen reader has been done |
| Low | The build tools have known problems (`npm audit`). None of them are part of the program people download |

Fixed before 0.1.0: the window did not fit on small or strongly scaled screens, and a missing library drive was not mentioned.
