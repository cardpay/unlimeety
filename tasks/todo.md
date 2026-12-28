## TinyASR
- [x] Verify independent CLI and pinned on-demand language packs.
- [x] Route live chunks and saved audio through the CLI, retaining speaker processing and Whisper.
- [x] Set both picker defaults, preserve saved choices, update model management.
- [x] Test JS, Swift, synthetic speech and document distribution boundary.

## Review
- Passed all 449 Node tests with model fixtures and 36 Electron layout checks.
- Verified a clean English download and all seven assets against the pinned upstream tree.
- Swift debug and release helper builds passed. Synthetic English and Russian CLI checks passed.
  Verified Live partial/final text and file timestamps, errors and cancellation using synthetic audio.
- XCTest unavailable with Command Line Tools. Ran the new checks through a standalone Swift harness.
- Physical capture, real speaker labeling, signed packaging and comparative accuracy remain untested.
