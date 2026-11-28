'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath, pathToFileURL } = require('node:url');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
const { repairUnfinalizedWav } = require('../wav-repair');

const MAIN = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

function sourceBlock(marker) {
    const start = MAIN.indexOf(marker);
    assert.notEqual(start, -1, marker);
    let depth = 0;
    for (let i = MAIN.indexOf('{', start + marker.length); i < MAIN.length; i++) {
        if (MAIN[i] === '{') depth++;
        if (MAIN[i] === '}' && --depth === 0) return MAIN.slice(start, i + 1);
    }
    assert.fail(`Unbalanced source block: ${marker}`);
}

// Exercise the shipped IPC callbacks and config writer against a scratch
// profile. Stubs stand in for Electron and the transcription helper.
const setup = new Function(
    'fs', 'path', 'os', 'app', 'dialog', 'mainWindow', 'ipcMain', 'fileURLToPath', 'pathToFileURL', 'process',
    'spawnHelperWithJsonStdout', 'repairUnfinalizedWav',
    `
    ${MAIN.slice(MAIN.indexOf('let updateGate = null;'), MAIN.indexOf("app.on('before-quit', (event)"))}
    ${MAIN.slice(MAIN.indexOf('const DEFAULT_STORAGE_FOLDERS'), MAIN.indexOf('// ─── Job queue'))}
    const NODE_ERRNO_MESSAGE_RE = /^[A-Z][A-Z0-9]+:.+,\\s+\\w+\\s+'/;
    const OPEN_ALLOWED_EXT = new Set(['.txt', '.md']);
    ${MAIN.match(/const AUDIO_EXTS = [^\n]+/)[0]}
    ${MAIN.match(/const WHISPER_MODEL_RE = [^\n]+/)[0]}
    const allowedReadPaths = new Set();
    const contentIndex = new Map();
    const spokenTurnsIndex = new Map();
    const SELF_WRITE_WINDOW_MS = 500;
    let stopLibraryWatch;
    let stopRecordingsWatch;
    const quitting = false;
    const quitFlushing = false;
    const currentFilePath = null;
    let jobs = [];
    const recorder = { outputPath: null };
    const live = { outputPath: null };
    const transcriber = {};
    const queue = { list: () => jobs, submit(type, filePath) {
        const job = { id: 'test-job', filePath, type, status: 'queued' };
        jobs.push(job);
        return job;
    } };
    let lastSelfWrite;
    function findExistingSummaryPath() { return null; }
    function liveModelDir() { return '/mock-models'; }
    function noteSessionFlushed() {}
    function readNotesSidecar() { return []; }
    function buildNoteBlocks() { return []; }
    function formatHms() { return '00:00'; }
    function humanizeSpeakerLabel(name) { return name; }
    function recordSendToRenderer(event) { mainWindow.webContents.send('record:event', event); }
    function interleaveNotes(blocks) { return blocks.map(item => item.block).join('\\n'); }
    ${[
        'configPath', 'readConfig', 'writeConfig', 'writeFileAtomic', 'describeFsError',
        'absoluteStoragePath', 'configuredStorageFolder', 'initializeStorageFolders',
        'stopStorageChangeTimer', 'applyPendingStorageFolders', 'activateSavedStorageFolders',
        'restartStorageWatches', 'watchTranscriptsFolder', 'watchRecordingsFolder',
        'customStorageActive', 'storagePathOccupied',
        'storageFolderUsable', 'createDefaultStorageFolder', 'requireStorageFolder',
        'storageFolderSettings', 'saveStorageFolder', 'fromMain',
        'confineOpenPath', 'parseProtocolUrl', 'isPathInside', 'canReadPath', 'canWritePath',
        'headerValue', 'sanitizeFilenameBase', 'uniqueFilePath',
        'readAssociationHeader', 'trustedAudioPath', 'confirmedRelatedAudioPath', 'matchesRecordingDate',
        'parseTranscriptHeaderMain', 'findRelatedAudioPaths', 'sanitizeRecordingName',
        'transcriptMatchesRecording', 'recordingTranscriptPath', 'recordingTranscriptIndex',
        'recordingTranscriptFiles', 'matchedRecordingTranscript', 'recordingArtifactsOccupied',
        'notesSidecarPath', 'newRecordingPath', 'isRecordingPathTaken', 'watchStorageFolder',
        'withRecordingSource', 'recordingSourceValue', 'setHeaderLine', 'moveNotesSidecar',
        'removeNotesSidecar', 'usesManagedRecordingSidecar', 'registerReadablePath', 'mergeParticipants',
        'queueAutoTranscribe', 'recordHandleEvent',
    ].map(name => sourceBlock(`function ${name}(`)).join('\n')}
    ${sourceBlock('async function runRecordTranscribeJob(')}
    ${['settings:getStorageFolders', 'settings:chooseStorageFolder', 'settings:resetStorageFolder',
        'transcripts:create', 'record:list', 'record:rename', 'transcripts:rename', 'transcripts:delete',
        'record:autoQueueTranscribe']
        .map(channel => sourceBlock(`ipcMain.handle('${channel}'`) + ');')
        .join('\n')}
    initializeStorageFolders();
    return { canReadPath, canWritePath, parseProtocolUrl, requireStorageFolder,
        findRelatedAudioPaths, newRecordingPath, runRecordTranscribeJob, watchStorageFolder, registerReadablePath,
        live, recorder, recordHandleEvent, closingRecordHelpers, watchTranscriptsFolder, watchRecordingsFolder,
        setJobs(next) { jobs = next; },
        stop() { stopStorageChangeTimer(); stopLibraryWatch?.(); stopRecordingsWatch?.(); },
        get active() { return { transcripts: TRANSCRIPTS_FOLDER, recordings: RECORDINGS_FOLDER }; } };
    `,
);

function fixture(t, config) {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'storage-folders-')));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const configPath = path.join(root, 'config.json');
    const defaults = {
        recordings: path.join(root, 'Downloads', 'Meet_Recordings'),
        transcripts: path.join(root, 'Downloads', 'Meet_Transcripts'),
    };
    const custom = {
        recordings: path.join(root, 'Custom audio'),
        transcripts: path.join(root, 'Custom transcripts'),
    };
    for (const folder of Object.values(custom)) fs.mkdirSync(folder);
    if (config) fs.writeFileSync(configPath, JSON.stringify(config));

    const frame = {};
    const messages = [];
    const window = { isDestroyed: () => false, webContents: {
        mainFrame: frame, isDestroyed: () => false, send: (channel, data) => messages.push([channel, data]),
    } };
    const main = { sender: window.webContents, senderFrame: frame };
    const panel = { sender: {} };
    const subframe = { sender: main.sender, senderFrame: {} };
    let pick = { canceled: true, filePaths: [] };
    let failWrite = false;
    let transcription = null;
    const dialogCalls = [];
    const dialog = {
        showOpenDialog: async (...args) => { dialogCalls.push(args); return pick; },
        showMessageBoxSync: () => 0,
    };
    const fixtureFs = {
        ...fs,
        renameSync: (from, to) => {
            if (failWrite && to === configPath) throw new Error('Simulated write failure.');
            fs.renameSync(from, to);
        },
    };
    function launch() {
        const handlers = new Map();
        const app = { getPath: () => root, addRecentDocument() {} };
        const content = setup(fixtureFs, path, { homedir: () => root }, app, dialog, window, {
            handle: (channel, handler) => handlers.set(channel, handler),
        }, fileURLToPath, pathToFileURL, { platform: 'darwin', pid: process.pid }, onEvent => {
            assert.ok(transcription, 'Preflight should finish before starting the helper');
            const proc = {
                on() {},
                kill() {},
                stdin: {
                    write() {
                        setImmediate(() => {
                            onEvent({ type: 'segment', final: true, speaker: 'Speaker', start: 0, end: 1, text: transcription });
                            onEvent({ type: 'stopped' });
                        });
                    },
                    end() {},
                },
            };
            return { ok: true, proc };
        }, repairUnfinalizedWav);
        t.after(content.stop);
        return { content, call: (channel, event = main, ...args) => handlers.get(channel)(event, ...args) };
    }
    return {
        root, defaults, custom, launch, main, panel, subframe, dialogCalls, messages,
        select: folder => { pick = { canceled: false, filePaths: [folder] }; },
        cancel: () => { pick = { canceled: true, filePaths: [] }; },
        failWrite: () => { failWrite = true; },
        mockTranscription: text => { transcription = text; },
        readConfig: () => JSON.parse(fs.readFileSync(configPath, 'utf8')),
        writeConfig: cfg => fs.writeFileSync(configPath, JSON.stringify(cfg)),
    };
}

test('the original Downloads folders are the defaults for absent and malformed overrides', async (t) => {
    const f = fixture(t, { glossary: 'existing' });
    for (const cfg of [null, {}, { recordingsFolder: 'relative/path', transcriptsFolder: 42 },
        { recordingsFolder: `${f.root}\0broken`, transcriptsFolder: [] }]) {
        f.writeConfig(cfg);
        const { content, call } = f.launch();
        assert.deepEqual(content.active, f.defaults);
        assert.deepEqual(call('settings:getStorageFolders'), {
            ok: true,
            recordings: { path: f.defaults.recordings, isDefault: true, unavailable: false },
            transcripts: { path: f.defaults.transcripts, isDefault: true, unavailable: false },
        });
    }
    assert.equal(fs.existsSync(f.defaults.transcripts), false);
    const result = await f.launch().call('transcripts:create', f.main, { title: 'Example', content: 'Hello' });
    assert.equal(result.ok, true);
    assert.equal(path.dirname(result.filePath), f.defaults.transcripts);
});

test('picker and reset persist each choice independently and update active storage immediately', async (t) => {
    const f = fixture(t, { glossary: 'existing' });
    const first = f.launch();
    f.select(f.custom.recordings);
    const audio = await first.call('settings:chooseStorageFolder', f.main, 'recordings', '/ignored');
    assert.deepEqual(audio, { ok: true, folder: {
        path: f.custom.recordings, isDefault: false, unavailable: false,
    } });
    assert.deepEqual(f.dialogCalls[0][1].properties, ['openDirectory', 'createDirectory']);
    assert.deepEqual(f.readConfig(), { recordingsFolder: f.custom.recordings, glossary: 'existing' });

    const oldSession = await first.call('transcripts:create', f.main, { title: 'Before change', content: 'Hello' });
    assert.equal(path.dirname(oldSession.filePath), f.defaults.transcripts);
    f.select(f.custom.transcripts);
    assert.equal((await first.call('settings:chooseStorageFolder', f.main, 'transcripts')).ok, true);
    assert.deepEqual(first.content.active, f.custom);
    const newSession = await first.call('transcripts:create', f.main, { title: 'After change', content: 'Hello' });
    assert.equal(path.dirname(newSession.filePath), f.custom.transcripts);
    assert.equal(first.content.canWritePath(oldSession.filePath), true, 'the just-created transcript can still open and save');
    const reset = first.call('settings:resetStorageFolder', f.main, 'recordings');
    assert.deepEqual(reset, { ok: true, folder: {
        path: f.defaults.recordings, isDefault: true, unavailable: false,
    } });
    assert.deepEqual(first.content.active, { ...f.custom, recordings: f.defaults.recordings });
    assert.deepEqual(f.readConfig(), { transcriptsFolder: f.custom.transcripts, glossary: 'existing' });
    assert.deepEqual(f.launch().content.active, { ...f.custom, recordings: f.defaults.recordings });
    assert.ok(fs.existsSync(oldSession.filePath) && fs.existsSync(newSession.filePath));
});

test('both folders wait for Live save, recorder handoff and queued work, then switch automatically', async (t) => {
    const f = fixture(t, {});
    const { call, content } = f.launch();
    const pathInOldFolder = path.join(f.defaults.recordings, 'Meeting.wav');
    fs.mkdirSync(f.defaults.recordings, { recursive: true });
    fs.writeFileSync(pathInOldFolder, Buffer.alloc(128));
    content.live.outputPath = pathInOldFolder;
    f.select(f.custom.transcripts);
    assert.equal((await call('settings:chooseStorageFolder', f.main, 'transcripts')).folder.activePath, f.defaults.transcripts);
    f.select(f.custom.recordings);
    assert.equal((await call('settings:chooseStorageFolder', f.main, 'recordings')).folder.activePath, f.defaults.recordings);
    assert.deepEqual(content.active, f.defaults, 'Live still owns its WAV after its helper exits');

    const closingHelper = {};
    content.closingRecordHelpers.add(closingHelper);
    content.live.outputPath = null;
    assert.deepEqual(call('settings:getStorageFolders').recordings.activePath, f.defaults.recordings);
    content.recordHandleEvent({ type: 'recordSaved', path: pathInOldFolder }, pathInOldFolder);
    content.closingRecordHelpers.delete(closingHelper);
    assert.equal(call('settings:getStorageFolders').transcripts.activePath, f.defaults.transcripts);
    assert.equal(call('record:autoQueueTranscribe', f.main, pathInOldFolder, 'en', []).ok, true);
    assert.equal(call('settings:getStorageFolders').transcripts.activePath, f.defaults.transcripts);
    assert.deepEqual(content.active, f.defaults, 'the job was queued against the old roots');

    content.setJobs([{ status: 'running' }]);
    assert.equal(call('settings:getStorageFolders').recordings.activePath, f.defaults.recordings);
    content.setJobs([{ status: 'done' }]);
    for (let i = 0; i < 25 && content.active.recordings !== f.custom.recordings; i++) await delay(40);
    assert.deepEqual(content.active, f.custom);
    assert.equal(call('settings:getStorageFolders').recordings.activePath, undefined);
    assert.ok(f.messages.some(([event]) => event === 'settings:storageFoldersChanged'));
    assert.ok(fs.existsSync(pathInOldFolder));
});

test('skipping a short recording releases the handoff before the next operation', async (t) => {
    const f = fixture(t);
    const { call, content } = f.launch();
    const wav = path.join(f.defaults.recordings, 'Short.wav');
    content.recordHandleEvent({ type: 'recordSaved' }, wav);
    f.select(f.custom.transcripts);
    assert.equal((await call('settings:chooseStorageFolder', f.main, 'transcripts')).folder.activePath, f.defaults.transcripts);
    assert.equal(call('record:autoQueueTranscribe', f.panel, wav, '', [], true).error, 'Forbidden');
    assert.equal(content.active.transcripts, f.defaults.transcripts);
    assert.equal(call('record:autoQueueTranscribe', f.main, wav, '', [], true).ok, true);
    const result = await call('transcripts:create', f.main, { title: 'Next meeting', content: 'Hello' });
    assert.equal(path.dirname(result.filePath), f.custom.transcripts);
});

test('cancel, unusable picks and failed config saves preserve the previous choice', async (t) => {
    const f = fixture(t);
    const previous = { recordingsFolder: f.custom.recordings, glossary: 'existing' };
    f.writeConfig(previous);
    const { call } = f.launch();
    const choose = () => call('settings:chooseStorageFolder', f.main, 'recordings');
    f.cancel();
    assert.deepEqual(await choose(), { ok: false, canceled: true });
    const notDirectory = path.join(f.root, 'ordinary.txt');
    fs.writeFileSync(notDirectory, 'contents');
    for (const folder of [notDirectory, path.join(f.root, 'unmounted'), 'relative/path']) {
        f.select(folder);
        assert.match((await choose()).error, /existing folder/);
        assert.deepEqual(f.readConfig(), previous);
    }
    f.select(f.custom.transcripts);
    f.failWrite();
    assert.match((await choose()).error, /Could not save/);
    assert.match(call('settings:resetStorageFolder', f.main, 'recordings').error, /Could not reset/);
    assert.deepEqual(f.readConfig(), previous);
    assert.equal(fs.readdirSync(f.root).some(name => name.endsWith('.tmp')), false);
});

test('storage IPC requires the main frame and accepts only a folder kind', async (t) => {
    const f = fixture(t, { glossary: 'existing' });
    const { call } = f.launch();
    for (const channel of ['settings:getStorageFolders', 'settings:chooseStorageFolder', 'settings:resetStorageFolder']) {
        for (const event of [f.panel, f.subframe]) {
            assert.deepEqual(await call(channel, event, 'recordings'), { ok: false, error: 'Forbidden' });
        }
    }
    for (const value of [f.custom.recordings, 'toString', '__proto__', ['recordings']]) {
        assert.match((await call('settings:chooseStorageFolder', f.main, value)).error, /Unknown/);
        assert.match(call('settings:resetStorageFolder', f.main, value).error, /Unknown/);
    }
    assert.equal(f.dialogCalls.length, 0);
    assert.deepEqual(f.readConfig(), { glossary: 'existing' });
});

test('an unavailable custom folder keeps its configured path and is never re-created', async (t) => {
    const f = fixture(t);
    f.writeConfig({ recordingsFolder: f.custom.recordings, transcriptsFolder: f.custom.transcripts });
    fs.rmdirSync(f.custom.recordings);
    fs.rmdirSync(f.custom.transcripts);
    const { content, call } = f.launch();
    assert.deepEqual(content.active, f.custom);
    assert.equal(call('settings:getStorageFolders').transcripts.unavailable, true);
    assert.equal(call('settings:getStorageFolders').recordings.unavailable, true);
    const created = await call('transcripts:create', f.main, { title: 'Example', content: 'Hello' });
    assert.match(created.error, /transcript folder is unavailable/);
    assert.throws(() => content.requireStorageFolder('recordings', content.active.recordings), /audio folder is unavailable/);
    for (const folder of [...Object.values(f.custom), ...Object.values(f.defaults)]) {
        assert.equal(fs.existsSync(folder), false);
    }
    assert.deepEqual(f.readConfig(), { recordingsFolder: f.custom.recordings, transcriptsFolder: f.custom.transcripts });
});

test('the active folders are managed roots and protocol still uses only the Downloads transcript root', (t) => {
    const f = fixture(t);
    f.writeConfig({ recordingsFolder: f.custom.recordings, transcriptsFolder: f.custom.transcripts });
    fs.mkdirSync(f.defaults.transcripts, { recursive: true });
    const chromeTranscript = path.join(f.defaults.transcripts, 'Chrome meeting.txt');
    const desktopTranscript = path.join(f.custom.transcripts, 'Desktop meeting.txt');
    const recording = path.join(f.custom.recordings, 'Desktop meeting.wav');
    for (const file of [chromeTranscript, desktopTranscript, recording]) fs.writeFileSync(file, 'example');
    const { content } = f.launch();
    assert.equal(content.canReadPath(desktopTranscript), true);
    assert.equal(content.canReadPath(recording), true);
    assert.equal(content.canWritePath(path.join(f.custom.transcripts, 'new.txt')), true);
    assert.equal(content.canWritePath(path.join(f.custom.recordings, 'new.wav')), true);
    assert.equal(content.canReadPath(chromeTranscript), false);
    const protocol = file => content.parseProtocolUrl(`unlimeety://open?file=${encodeURIComponent(file)}`);
    assert.equal(protocol(chromeTranscript), fs.realpathSync(chromeTranscript));
    assert.equal(protocol(desktopTranscript), null);
});

test('picker saves a directory alias as the canonical path and flags an occupied default', async (t) => {
    const f = fixture(t);
    fs.mkdirSync(path.dirname(f.defaults.transcripts));
    fs.writeFileSync(f.defaults.transcripts, 'An ordinary file');
    const alias = path.join(f.root, 'Audio alias');
    fs.symlinkSync(f.custom.recordings, alias, 'junction');
    const { call } = f.launch();
    assert.equal(call('settings:getStorageFolders').transcripts.unavailable, true);
    f.select(alias);
    const selected = await call('settings:chooseStorageFolder', f.main, 'recordings');
    assert.equal(selected.folder.path, fs.realpathSync(alias));
    assert.equal(f.readConfig().recordingsFolder, f.custom.recordings);
    fs.unlinkSync(alias);
    assert.equal(f.launch().content.active.recordings, f.custom.recordings);
});

test('a same-stem collision has no association, cannot overwrite a transcript and does not cascade on rename or delete', async (t) => {
    const f = fixture(t, {});
    f.writeConfig({ recordingsFolder: f.custom.recordings, transcriptsFolder: f.custom.transcripts });
    const { content, call } = f.launch();
    const recording = path.join(f.custom.recordings, 'Collision.wav');
    const transcript = path.join(f.custom.transcripts, 'Collision.txt');
    const partial = path.join(f.custom.transcripts, 'Collision.partial.txt');
    const unrelated = 'Meeting: Unrelated\nRecorded-At: 2000-01-01T00:00:00.000Z\n\nKeep this text\n';
    fs.writeFileSync(recording, 'Audio bytes');
    fs.writeFileSync(transcript, unrelated);
    fs.writeFileSync(partial, unrelated);
    assert.deepEqual(content.findRelatedAudioPaths(transcript), []);
    assert.equal(call('record:list')[0].hasTranscript, false);
    assert.match((await content.runRecordTranscribeJob({ filePath: recording })).error, /Rename that transcript or this recording/);
    assert.equal(fs.readFileSync(transcript, 'utf8'), unrelated);
    const renamed = await call('record:rename', f.main, recording, 'New recording name');
    assert.equal(renamed.ok, true);
    assert.equal(fs.readFileSync(transcript, 'utf8'), unrelated);
    assert.equal(fs.readFileSync(partial, 'utf8'), unrelated);

    fs.writeFileSync(recording, 'A second recording');
    const moved = await call('transcripts:rename', f.main, transcript, 'New transcript name');
    assert.equal(moved.ok, true);
    assert.equal(fs.readFileSync(recording, 'utf8'), 'A second recording');
    fs.writeFileSync(transcript, unrelated);
    assert.equal((await call('transcripts:delete', f.main, transcript)).ok, true);
    assert.equal(fs.readFileSync(recording, 'utf8'), 'A second recording');
});

test('trusted sources and timestamp-matched older Live transcripts stay paired after renaming', async (t) => {
    const f = fixture(t);
    f.writeConfig({ recordingsFolder: f.custom.recordings, transcriptsFolder: f.custom.transcripts });
    const { call, content } = f.launch();
    const wav = path.join(f.custom.recordings, 'Older live.wav');
    const older = path.join(f.custom.transcripts, 'Older live.txt');
    fs.writeFileSync(wav, 'Audio');
    const stat = fs.statSync(wav);
    const timestamp = new Date(stat.birthtimeMs || stat.mtimeMs).toISOString();
    fs.writeFileSync(older, `Meeting: Older Live\nRecorded-At: ${timestamp}\n\nText\n`);
    assert.deepEqual(content.findRelatedAudioPaths(older), [wav]);
    const moved = await call('transcripts:rename', f.main, older, 'Updated live');
    assert.equal(moved.ok, true);
    const renamedAudio = content.findRelatedAudioPaths(moved.newFilePath)[0];
    assert.ok(renamedAudio);
    assert.equal(call('record:list')[0].transcriptPath, moved.newFilePath);

    const unrelated = path.join(f.custom.transcripts, 'Another audio.txt');
    const partial = path.join(f.custom.transcripts, 'Surviving rename.partial.txt');
    fs.writeFileSync(unrelated, 'Meeting: A different transcript\n\nText\n');
    fs.writeFileSync(partial, `Meeting: A partial\nStatus: PARTIAL\nSource: ${renamedAudio}\n\nText\n`);
    const movedAgain = await call('record:rename', f.main, renamedAudio, 'Another audio');
    assert.equal(movedAgain.ok, true);
    assert.notEqual(path.basename(movedAgain.newFilePath), 'Another audio.wav');
    const paired = call('record:list')[0];
    assert.equal(paired.hasTranscript, true);
    assert.deepEqual(content.findRelatedAudioPaths(paired.transcriptPath), [movedAgain.newFilePath]);
    const renamedPartial = fs.readdirSync(f.custom.transcripts).find(name => name.endsWith('.partial.txt'));
    assert.deepEqual(content.findRelatedAudioPaths(path.join(f.custom.transcripts, renamedPartial)), [movedAgain.newFilePath]);
    assert.match(fs.readFileSync(unrelated, 'utf8'), /different transcript/);
});

test('an imported Source can link its own audio without touching same-stem notes in managed storage', async (t) => {
    const f = fixture(t);
    f.writeConfig({ recordingsFolder: f.custom.recordings, transcriptsFolder: f.custom.transcripts });
    const { call, content } = f.launch();
    const picked = path.join(f.root, 'Imported.wav');
    const managed = path.join(f.custom.recordings, 'Imported.wav');
    const notes = path.join(f.custom.recordings, 'Imported.notes.json');
    const transcript = path.join(f.custom.transcripts, 'Imported.txt');
    fs.writeFileSync(picked, 'Imported audio');
    fs.writeFileSync(managed, 'Managed audio');
    fs.writeFileSync(notes, 'Managed notes');
    fs.writeFileSync(transcript, `Meeting: Imported\nSource: ${picked}\n\nUnrelated notes\n`);
    assert.deepEqual(content.findRelatedAudioPaths(transcript), []);
    content.registerReadablePath(picked);
    assert.deepEqual(content.findRelatedAudioPaths(transcript), [picked]);
    assert.equal((await call('transcripts:delete', f.main, transcript)).ok, true);
    assert.equal(fs.existsSync(picked), false);
    assert.equal(fs.readFileSync(managed, 'utf8'), 'Managed audio');
    assert.equal(fs.readFileSync(notes, 'utf8'), 'Managed notes');
});

test('new recording names avoid transcripts, partials and notes with the same stem', (t) => {
    const f = fixture(t);
    f.writeConfig({ recordingsFolder: f.custom.recordings, transcriptsFolder: f.custom.transcripts });
    const { content } = f.launch();
    fs.writeFileSync(path.join(f.custom.transcripts, 'Meeting.txt'), 'Existing transcript');
    fs.writeFileSync(path.join(f.custom.transcripts, 'Meeting (2).partial.txt'), 'Existing partial');
    fs.writeFileSync(path.join(f.custom.recordings, 'Meeting (3).notes.json'), 'Existing notes');
    assert.equal(content.newRecordingPath('Meeting'), path.join(f.custom.recordings, 'Meeting (4).wav'));
});

test('queued transcription rejects unavailable storage before launching the helper', async (t) => {
    const f = fixture(t);
    f.writeConfig({ recordingsFolder: f.custom.recordings, transcriptsFolder: f.custom.transcripts });
    const recording = path.join(f.custom.recordings, 'Record.wav');
    fs.writeFileSync(recording, 'Audio');
    fs.rmdirSync(f.custom.transcripts);
    const result = await f.launch().content.runRecordTranscribeJob({ filePath: recording });
    assert.match(result.error, /transcript folder is unavailable/);
    assert.equal(fs.existsSync(f.custom.transcripts), false);
});

test('retranscription updates its verified renamed transcript and removes only its verified salvage', async (t) => {
    const f = fixture(t);
    f.writeConfig({ recordingsFolder: f.custom.recordings, transcriptsFolder: f.custom.transcripts });
    const wav = path.join(f.custom.recordings, 'Original.wav');
    const canonical = path.join(f.custom.transcripts, 'Original.txt');
    const unrelatedPartial = path.join(f.custom.transcripts, 'Original.partial.txt');
    const renamed = path.join(f.custom.transcripts, 'Renamed.partial.txt');
    const partial = path.join(f.custom.transcripts, 'Renamed (2).partial.txt');
    const unrelated = 'Meeting: Unrelated\nStatus: PARTIAL\n\nLeave this file alone\n';
    fs.writeFileSync(wav, 'audio');
    fs.writeFileSync(canonical, unrelated);
    fs.writeFileSync(unrelatedPartial, unrelated);
    fs.writeFileSync(renamed, `Meeting: Renamed\nSource: ${wav}\n\nPrior transcript\n`);
    fs.writeFileSync(partial, `Meeting: Earlier attempt\nStatus: PARTIAL\nSource: ${wav}\n\nSaved progress\n`);
    f.mockTranscription('New transcript text');
    const result = await f.launch().content.runRecordTranscribeJob({ filePath: wav }, () => {});
    assert.deepEqual(result, { ok: true, transcriptPath: renamed });
    assert.match(fs.readFileSync(renamed, 'utf8'), /New transcript text/);
    assert.equal(fs.readFileSync(canonical, 'utf8'), unrelated);
    assert.equal(fs.readFileSync(unrelatedPartial, 'utf8'), unrelated);
    assert.equal(fs.existsSync(partial), false);
});

test('a custom folder watch binds after reconnect, then monitors a replacement', async (t) => {
    const f = fixture(t);
    fs.rmdirSync(f.custom.transcripts);
    const { content } = f.launch();
    let bindings = 0;
    const stop = content.watchStorageFolder('transcripts', f.custom.transcripts, rebind => { if (rebind) bindings++; });
    t.after(stop);
    assert.equal(fs.existsSync(f.custom.transcripts), false);
    fs.mkdirSync(f.custom.transcripts);
    async function waitForBinding(count) {
        for (let i = 0; i < 50 && bindings < count; i++) await delay(60);
        assert.equal(bindings, count);
    }
    await waitForBinding(1);
    fs.renameSync(f.custom.transcripts, f.custom.transcripts + ' detached');
    fs.mkdirSync(f.custom.transcripts);
    await waitForBinding(2);
    stop();
    await delay(250);
    assert.equal(bindings, 2);
});
