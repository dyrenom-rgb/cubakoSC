# For anyone, or any agent, working on cubakoSC

cubakoSC is a Windows screen recorder and editor: Electron, plain JavaScript, no bundler. FFmpeg does the video work.

Read in this order: [docs/design.md](docs/design.md) (how it works), [docs/development/HANDOFF.md](docs/development/HANDOFF.md)
(where things stand), [docs/development/DECISIONS.md](docs/development/DECISIONS.md) (why).

```
npm install && npm run vendor    once
npm start                        run
npm test                         quick tests
node tests/e2e.js editor         one part of the tests that drive the real app; npm run test:e2e runs all
npm run dist                     build into dist/latest
```

The app was called Screenit until 0.1.0. `src/main/settings.js` brings over what an old copy had saved. In code, use `app.name`
or `NAME` from `src/ui/dom.js` rather than writing the name out.

Rules:
- Square corners, few colours, plain words. It should look like a tool, not a website.
- What the preview shows and what the export makes must match. They share the numbers in `src/shared/geometry.js`.
- No requests to the internet, no telemetry, no administrator rights.
- Old projects must keep opening. `upgradeEdit` in `src/shared/geometry.js` is where old files are adapted. Inside files,
  annotations are still called `paint` and desktop sound `pc`.
- The end-to-end tests use the real screen, mouse and clipboard. Windows limits how many captures can run at once, so do
  not run `capture`, `signs`, `sound`, `mic` or `audio` beside each other.
- Do not publish, push, tag or change the license without the owner's word.
- Never commit `vendor/`, `dist/`, captures, keys or personal details.
