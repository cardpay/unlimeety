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

## Live freeze and empty recording
- [x] Check the WAV, transcript, alternate files, running helpers and diagnostics.
- [x] Reproduce the failure and isolate capture, decode and finalization.
- [x] Fix confirmed causes and test with synthetic audio.
- [x] Verify and install the signed local beta when idle.

### Live freeze review
- The original WAV contained only a header. The logs cannot identify which input stalled. Preserve the files.
- Reproduced a subprocess wait hang on two simultaneous decoders. The same replay now returns all eight final segments.
- Verified single-input dropout on both sides, a 36,800-frame WAV round trip, and the empty recording warning. The save handler skipped the empty WAV and queued valid audio.
- All 449 desktop tests and 36 layout checks passed. Swift checks used standalone harnesses. No physical capture test.
- Signed local beta 1.8.2-beta.0.local.2 installed and launched. Signature and synthetic file transcription passed before and after installation.

## Publish 1.8.2-beta.1
- [x] Refresh dependencies, review audit, run tests and layout checks.
- [ ] Sign and notarize the app and DMG. Verify the update ZIP and bundled helpers.
- [ ] Push beta, check draft downloads, publish as prerelease and verify stable is unchanged.

### Release review
- Production audit clean. All 449 tests and 36 layout checks passed. Verified signed app and helper entitlements, packaged TinyASR and synthetic transcription.
- Apple submission pending resolution of the missing notarization profile. Keep publication gated on notarization and draft asset validation.
