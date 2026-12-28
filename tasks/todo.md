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

## Local beta with automatic Record transcription
- [x] Use the shared TinyASR default after Record, update copy and tests.
- [x] Run regression tests and build a signed local beta app.
- [x] Check active work, install, verify signature and exercise the packaged CLI.

### Local beta review
- The original packaged CLI failed because Electron disables RunAsNode. Kept the fuse disabled and packaged a signed standalone executable with a verified Node runtime.
- Passed 449 tests with the standalone CLI and 36 layout checks. Swift harness verified process handling and synthetic Live partial and final output.
- Verified the signed installed 1.8.2-beta.0.local bundle, two timed segments from a synthetic WAV and startup of the app and helper. Kept the previous bundle for rollback.
- No microphone or speaker identification test, notarization or publication.

## Local ASR comparison
- [x] Select one recent saved WAV and verify model caches.
- [x] Time both installed engines on identical audio with speaker labeling disabled.
- [x] Check disputed passages against audio and verify language pack counts and sizes.

### Comparison review
- Four local runs per engine. Checked a listening reference against both raw outputs. Keep the private audio, report and transcript text outside this repository.
- Verified single-pack and four-pack behavior. Both model cards now display counts. All 449 tests and 36 layout checks passed.
