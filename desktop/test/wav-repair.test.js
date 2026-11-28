'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { repairUnfinalizedWav } = require('../wav-repair');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wav-repair-'));
const recordings = path.join(root, 'recordings');
const elsewhere = path.join(root, 'elsewhere');
fs.mkdirSync(recordings);
fs.mkdirSync(elsewhere);
after(() => fs.rmSync(root, { recursive: true, force: true }));
let serial = 0;

function chunk(id, body, declared = body.length) {
    const header = Buffer.alloc(8);
    header.write(id); header.writeUInt32LE(declared, 4);
    return Buffer.concat([header, body, Buffer.alloc(body.length % 2)]);
}

const FMT = chunk('fmt ', Buffer.from('01000100803e0000007d000002001000', 'hex'));

function riff(chunks, declared) {
    const body = Buffer.concat([Buffer.from('WAVE'), ...chunks]);
    return Buffer.concat([chunk('RIFF', body, declared ?? body.length)]);
}

function interrupted(samples) {
    return riff([chunk('JUNK', Buffer.alloc(28)), FMT, chunk('FLLR', Buffer.alloc(4008)), chunk('data', samples, 0)], 4088);
}

function finalized(samples) {
    return riff([chunk('JUNK', Buffer.alloc(28)), FMT, chunk('FLLR', Buffer.alloc(4008)), chunk('data', samples)]);
}

function save(buffer, dir = recordings) {
    const file = path.join(dir, `${++serial}.wav`);
    fs.writeFileSync(file, buffer);
    return file;
}

function samples(bytes) {
    const buffer = Buffer.alloc(bytes);
    for (let i = 0; i < bytes; i++) buffer[i] = i % 251;
    return buffer;
}

test('repairs the header AVAudioFile leaves behind when a recording is interrupted', () => {
    const audio = samples(32000);
    const file = save(interrupted(audio));
    assert.equal(repairUnfinalizedWav(file, recordings), true);
    const fixed = fs.readFileSync(file);
    assert.equal(fixed.readUInt32LE(4), fixed.length - 8);
    assert.equal(fixed.toString('ascii', 4088, 4092), 'data');
    assert.equal(fixed.readUInt32LE(4092), audio.length);
    assert.deepEqual(fixed.subarray(4096), audio);
    assert.deepEqual(fixed, finalized(audio));
});

test('leaves a trailing half-written frame outside the data chunk', () => {
    const file = save(Buffer.concat([interrupted(samples(320)), Buffer.from([7])]));
    assert.equal(repairUnfinalizedWav(file, recordings), true);
    assert.equal(fs.readFileSync(file).readUInt32LE(4092), 320);
});

test('finishes a repair whose RIFF size write failed', () => {
    const audio = samples(32000);
    const file = save(interrupted(audio));
    const write = fs.writeSync;
    let writes = 0;
    fs.writeSync = (...args) => {
        if (++writes === 2) throw Object.assign(new Error('injected'), { code: 'EIO' });
        return write(...args);
    };
    try { assert.throws(() => repairUnfinalizedWav(file, recordings), { code: 'EIO' }); }
    finally { fs.writeSync = write; }
    assert.equal(fs.readFileSync(file).readUInt32LE(4), 4088);
    assert.equal(repairUnfinalizedWav(file, recordings), true);
    assert.deepEqual(fs.readFileSync(file), finalized(audio));
});

test('completes a header write that the OS accepts in pieces', () => {
    const audio = samples(32000);
    const file = save(interrupted(audio));
    const write = fs.writeSync;
    fs.writeSync = (fd, buffer, offset, length, position) => write(fd, buffer, offset, Math.min(length, 1), position);
    try { assert.equal(repairUnfinalizedWav(file, recordings), true); }
    finally { fs.writeSync = write; }
    assert.deepEqual(fs.readFileSync(file), finalized(audio));
});

test('leaves finalized files untouched, including an empty one followed by metadata', () => {
    const list = chunk('LIST', Buffer.concat([Buffer.from('INFO'), chunk('INAM', Buffer.from('Test\0\0'))]));
    for (const original of [
        finalized(samples(320)),
        riff([FMT, chunk('data', Buffer.alloc(0)), list]),
        riff([FMT, chunk('data', Buffer.alloc(0))]),
    ]) {
        const file = save(original);
        assert.equal(repairUnfinalizedWav(file, recordings), false);
        assert.deepEqual(fs.readFileSync(file), original);
    }
});

test('leaves non-PCM, empty and non-WAV files untouched', () => {
    const float = chunk('fmt ', Buffer.from('03000100803e000000fa000004002000', 'hex'));
    for (const original of [
        riff([float, chunk('data', samples(320), 0)], 36),
        interrupted(Buffer.alloc(0)),
        Buffer.from('ID3\u0004 not a wav at all'),
    ]) {
        const file = save(original);
        assert.equal(repairUnfinalizedWav(file, recordings), false);
        assert.deepEqual(fs.readFileSync(file), original);
    }
});

test('only touches regular files directly inside the recordings folder', () => {
    const original = interrupted(samples(320));
    const outside = save(original, elsewhere);
    assert.equal(repairUnfinalizedWav(outside, recordings), false);
    assert.deepEqual(fs.readFileSync(outside), original);

    const link = path.join(recordings, 'link.wav');
    fs.symlinkSync(outside, link);
    assert.throws(() => repairUnfinalizedWav(link, recordings), { code: 'ELOOP' });
    assert.deepEqual(fs.readFileSync(outside), original);
});

test('reports a recording it cannot write instead of skipping it', () => {
    const file = save(interrupted(samples(320)));
    fs.chmodSync(file, 0o444);
    if (process.getuid?.() === 0) return;
    assert.throws(() => repairUnfinalizedWav(file, recordings), { code: 'EACCES' });
});

const MAIN = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf-8');

function handlerSource(signature) {
    const start = MAIN.indexOf(signature);
    assert.notEqual(start, -1, `${signature} not found in main.js`);
    return MAIN.slice(start, MAIN.indexOf('\n}\n', start));
}

test('the library listing stays read-only', () => {
    assert.doesNotMatch(handlerSource("ipcMain.handle('record:list'"), /repairUnfinalizedWav/);
});

test('a recording is repaired before transcription unless a helper is still writing it', () => {
    const job = handlerSource('async function runRecordTranscribeJob(');
    const repair = job.indexOf('repairUnfinalizedWav(filePath, RECORDINGS_FOLDER)');
    assert.notEqual(repair, -1);
    assert.ok(repair < job.indexOf('spawn'), 'repair must run before the helper is spawned');
    const guard = job.slice(0, repair);
    assert.match(guard, /recorder\.proc && recorder\.outputPath === filePath/);
    assert.match(guard, /live\.proc && live\.outputPath === filePath/);
    assert.match(guard, /updateGate\?\.isReserved\(\)/);
    assert.match(guard, /canWritePath\(filePath\)/);
    assert.match(job.slice(repair, repair + 300), /return \{ ok: false, error: `Could not recover the interrupted recording/);
});

test('record:stop keeps the recording owned until the helper has exited', () => {
    const stop = handlerSource("ipcMain.handle('record:stop'");
    const wait = stop.slice(stop.indexOf('await new Promise'), stop.indexOf('recorder.outputPath = null'));
    assert.match(wait, /proc\.once\('exit', \(\) => \{ clearTimeout\(t\); clearTimeout\(kill\); resolve\(\); \}\)/);
    assert.doesNotMatch(wait.slice(wait.indexOf('setTimeout'), wait.indexOf("proc.once('exit'")), /resolve\(\)/);
});

test('every local module main.js requires is packaged', () => {
    const { build } = require('../package.json');
    const local = [...MAIN.matchAll(/require\('\.\/([^']+)'\)/g)].map(m => m[1].endsWith('.js') ? m[1] : `${m[1]}.js`);
    assert.ok(local.includes('wav-repair.js'));
    for (const file of local) assert.ok(build.files.includes(file), `${file} missing from build.files`);
});
