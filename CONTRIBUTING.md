# Contributing

Reports, ideas and code are welcome.

- **Something is wrong, or missing:** open an issue and pick the form that fits.
- **Code:** open an issue first for anything bigger than a small fix, so no work is wasted.

To run cubakoSC from its source, see "Build it yourself" in the [README](README.md). [docs/design.md](docs/design.md)
explains how it is put together.

Before sending a change:

1. `npm test` passes.
2. The parts of `npm run test:e2e` that your change touches pass. For one part: `node tests/e2e.js editor`.
   These use the real screen, mouse and clipboard, so leave the PC alone while they run.
3. It adds no request to the internet, and no new dependency without a good reason.
4. Only include work that is yours to give. It will be under the project's [license](LICENSE).

Never put private things in screenshots or test files. Be kind; see the [code of conduct](CODE_OF_CONDUCT.md).
