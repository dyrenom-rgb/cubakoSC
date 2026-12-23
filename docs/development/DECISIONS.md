# Decisions

| Decision | Why |
|---|---|
| Electron with plain JavaScript | One codebase for windows, canvas and video, with no build step for the interface |
| FFmpeg as a separate program | It does recording and export well, and running it separately keeps its GPL license apart from cubakoSC's own code |
| The full FFmpeg build, pinned by SHA-256 | It has the encoders for NVIDIA, AMD and Intel cards, and nobody can swap the file unnoticed |
| The internet is blocked inside the app | A program that sees the whole screen should be able to show that it sends nothing |
| No automatic updates | They would need the internet, and are unsafe without signed releases |
| Renamed from Screenit to cubakoSC before the first release | Other apps are already called Screenit |
| Projects are `.cubakosc` files | `.screenit` files from before still open |
| Installs for one user | No administrator rights needed |
| Effects and transitions were removed before 0.1.0 | The owner did not want them. Old projects open without them |
| The main window has its own address (`cubakosc://main`) | Electron remembers zoom per address. The main window can shrink on small screens without shrinking the snip screen |
| Closing the window keeps the program running | Shortcuts and replay must work while it is closed. Quit is in the icon beside the clock |
| Only `main` is stable; tags such as `v0.1.0` make releases | One person works on this, so a separate development branch would add work and no safety |
| No terms of service, refund policy or commercial terms | There is no service and nothing is sold. Such papers could contradict the license |
