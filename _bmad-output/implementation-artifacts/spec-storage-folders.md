---
title: 'Choose desktop audio and transcript folders'
type: 'feature'
created: '2026-11-28'
status: 'done'
baseline_revision: 'a66dc85b54a5dac36a6a0d3707b8f6ce156545aa'
review_loop_iteration: 0
followup_review_recommended: true
context: [AGENTS.md]
warnings: []
deferred:
  - summary: >-
      Retrying a failed Live transcript save within the stopped session needs a separate recovery flow.
    evidence: |-
      The existing stop flow clears the live output association after a failed save. When a destination disconnects mid-session, recovered audio can be transcribed from Meetings once the volume returns.
    location: desktop/renderer/live/live.js
    severity: medium
  - summary: >-
      An unresponsive network filesystem can block synchronous operations in the main process.
    evidence: |-
      Library scans, path checks, and artifact writes already use synchronous filesystem calls. Folder configuration uses those same operations for its managed roots.
    location: desktop/main.js
    severity: medium
---

<intent-contract>

## Intent

**Problem:** Desktop recordings and transcripts use fixed folders under Downloads.

**Approach:** Add separate folder choices to Settings. Apply the saved locations on the next app launch, keeping the destinations and the library aligned for the lifetime of each session.

## Boundaries & Constraints

**Always:** Keep the current Downloads paths as defaults. Use a native directory picker and the existing atomic config writer. Leave files in their current locations. Keep the extension's existing download and open flow.

**Block If:** A change requires moving or deleting the user's existing meeting files.

**Never:** Accept a renderer-provided folder path or widen the set of paths an external protocol URL can open.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Fresh Settings | Existing config without storage overrides | Show both original Downloads folders | Defaults also apply to malformed path values |
| Change and reset | Choose or reset one folder | Display and persist that choice independently | Cancel preserves the current choice |
| Unusable location | Chosen folder fails validation or cannot be saved | Preserve the previous config | Show an error next to the folder controls |
| Disconnected volume | A previously picked folder is missing | Keep the configured path and report that it is unavailable when saving | Only default folders can be auto-created |

</intent-contract>

## Code Map

- `desktop/main.js` uses `TRANSCRIPTS_FOLDER` and `RECORDINGS_FOLDER` in capture, transcription, access checks, and the library. Initialize both from `readConfig` before creating a window. Keep `confineOpenPath` on the original Downloads location for extension and external opens.
- `desktop/main.js` uses `fromMain` for native settings dialogs and `writeConfig` for atomic persistence. Reuse these in the folder handlers.
- `desktop/preload.js` owns the main window's settings surface. `desktop/renderer/app.js`, `index.html`, and `style.css` own the Settings modal and recording help copy.
- `desktop/test/path-guards.test.js` and `preload-split.test.js` cover confinement and main-window sender checks. Test the storage decisions with isolated directories and the actual handlers.

## Tasks & Acceptance

**Execution**

- [x] `desktop/main.js` resolves both destinations at startup, persists safe picker or reset choices, and uses the active paths for capture, transcript output, and library operations.
- [x] `desktop/preload.js` and `desktop/renderer/{app.js,index.html,style.css}` display both paths, offer native pickers and resets, and explain when the paths take effect.
- [x] `README.md` documents the two desktop settings and library behavior.
- [x] `desktop/test/` covers persistence, cancellation, sender validation, and the defaults and configurable roots.

**Acceptance Criteria**

- Given a saved audio folder and transcript folder, when the desktop app is relaunched, then audio from Live and Record goes to the selected audio folder, and new or generated transcripts go to the selected transcript folder.
- Given that a folder was changed while the app was open, when a recording or job finishes before the app restarts, then it still uses the paths active at launch.
- Given that the app has restarted with custom paths, when Meetings lists or searches files, then it uses the active folders and still pairs audio with its transcripts.
- Given that Chrome saved a transcript to its normal Downloads folder, when its link opens the file, then the desktop editor can still open it.

## Spec Change Log

## Review Triage Log

### 2026-11-28 — Review pass

- intent_gap: 0
- bad_spec: 0
- patch: 7 (high 1, medium 4, low 2)
- defer: 2 (high 0, medium 2, low 0)
- reject: 3 (high 0, medium 0, low 3)
- addressed_findings:
  - `[high]` `[patch]` Verify associations in custom storage and protect against unrelated files with the same stem during save, listing, rename, and delete.
  - `[medium]` `[patch]` Reattach custom folder watches after reconnect or replacement and refresh the library.
  - `[medium]` `[patch]` Check destination availability before Live capture and queued transcription, and again before writing.
  - `[medium]` `[patch]` Save the canonical picker path and show the current session path when a saved choice is pending.
  - `[medium]` `[patch]` Cover the rendered Settings controls and exercise capture, queue, listing, search, and Chrome opening in scratch Electron sessions.
  - `[low]` `[patch]` Report an occupied or inaccessible default folder in Settings.
  - `[low]` `[patch]` Describe how restarting affects the library view and when to finish active work.

## Verification

- Run `npm test` from `desktop/` and require all tests to pass.
- Run `npm run check:layout` from `desktop/` and require the Storage row and other layout checks to pass.
- Exercise the Settings display and the configured paths in a scratch Electron session.

## Auto Run Result

Status: done

Settings now stores the desktop audio and transcript folder choices independently. A session uses one set of roots for recording, transcript output, and Meetings. The native Chrome launch path uses its existing Downloads root.

- `desktop/main.js` loads and validates storage roots, watches custom folders, and protects pairing and writes against filename collisions.
- `desktop/preload.js` and `desktop/renderer/{app.js,index.html,style.css}` expose and display the folder paths and controls.
- `desktop/scripts/layout-check.mjs` and `desktop/test/` verify the settings, filesystem behavior, renderer layout, sender checks, and recovery cases.
- `README.md` documents default and custom storage behavior.

Review applied seven patches, deferred two existing limitations, and rejected three findings whose requested coverage or behavior was already verified or outside this change. Follow-up review recommended. One high, four medium, and two low patches produce a weighted medium and low score of 14, with a high patch independently triggering the recommendation.

`npm test` passed 442 tests, `npm run check:layout` passed 35 checks, and `git diff --check` passed. A scratch Electron profile exercised Settings selection and reset, restart, Live and queued Record outputs, Meetings listing and search, Chrome opening, volume reconnection, and collision handling. The smoke used synthetic audio and helper events, simulated native picker results, and emulated folder disconnection.
