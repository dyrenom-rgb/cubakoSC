# Privacy

Applies to cubakoSC 0.3.1. Written by the developer from how the program works; it has not been reviewed by a lawyer.

**cubakoSC collects nothing and sends nothing.** It has no account, telemetry, crash reports, ads or automatic updates.
Requests to the internet are blocked inside the app (`src/main/main.js`), and a test checks that they stay blocked.

## What it keeps on your PC

| What | Where | Removed when |
|---|---|---|
| Recordings, replays and exports | `Videos\cubakoSC`, or the folder you choose | You delete them |
| Screenshots | `Videos\cubakoSC\Screenshots`, or the folder you choose | You delete them |
| Projects | `Videos\cubakoSC\Projects`, or the folder you choose | You delete them |
| Copies of edited pictures you drag out | A `dragged` folder with the app's settings | cubakoSC next starts |
| Edits and preview pictures | `%APPDATA%\cubakoSC` | You delete that folder |
| Files you import | The `Imported` folder in your library; projects go to the projects folder. The folder each came from is noted with the settings | You delete them |
| Earlier copies of your edits | `Autosaves` in the projects folder, 30 for each edit | They are replaced by newer ones, or you delete the edit |
| Settings | `%APPDATA%\cubakoSC` | You delete that folder. Uninstalling leaves it |
| Copied screenshots | The Windows clipboard | Something else is copied |

The zip edition keeps all of this in its own `data` folder.

## What it can see and hear

- **Screen:** when you snip or record, and all the time while instant replay is on. Replay is off until you switch it on.
  It holds only the last moments you chose, and drops older ones.
- **Desktop sound:** while recording or replaying, unless you switch it off.
- **Microphone:** only after you switch it on in Settings.

A recording can include other people, messages and passwords that are on your screen. Look at it before you share it.
Rules about recording people differ by country; following them is up to you.

Windows can sync the clipboard or your Videos folder to the cloud if you switched that on. cubakoSC does not control that.
