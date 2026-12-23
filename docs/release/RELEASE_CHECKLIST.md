# Release checklist

1. Change `version` in `package.json`, run `npm install`, and add the changes to `CHANGELOG.md` and `RELEASE_NOTES.md`.
2. `npm test`, `npm run test:e2e` and `npm audit --omit=dev` pass.
3. New or changed parts are in `THIRD-PARTY-NOTICES.txt`.
4. Commit. The source zip is made from the last commit.
5. `npm run dist`, then scan `dist/latest` with Windows Defender.
6. Install, start, record, export and uninstall once, on a PC or account without cubakoSC.
7. The owner approves.
8. Push `main`, then push a tag such as `v0.1.0`. GitHub builds a **draft** release.
9. Check the draft and publish it.

Builds are repeatable in the sense that the same commit, `package-lock.json` and FFmpeg go in. The finished files are not
identical byte for byte, because they contain the time they were made.
