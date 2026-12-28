'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const downloader = require('../local-model-download');
const models = require('../tinyasr-models');

test('TinyASR only requests pinned files, shares packs and rejects corrupt cached bytes', async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'speech-models-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const requests = [];
    t.mock.method(downloader, 'downloadVerifiedArtifact', async options => {
        const { destination, url, expectedBytes, expectedSha256 } = options;
        assert.equal(path.dirname(destination), dir);
        assert.equal(url.origin, 'https://raw.githubusercontent.com');
        assert.ok(url.pathname.startsWith('/dkaraush/tinyasr/' + models.revision + '/'));
        assert.match(expectedSha256, /^[0-9a-f]{64}$/);
        requests.push(path.basename(destination));
        fs.closeSync(fs.openSync(destination, 'w'));
        fs.truncateSync(destination, expectedBytes);
    });
    const { ensure, installed } = models;
    const noop = () => {};
    await assert.rejects(ensure(dir, '../en', noop), /Unsupported/);
    await assert.rejects(ensure(dir, 'auto', noop, () => true), /canceled/);
    assert.deepEqual(requests, []);
    await Promise.all(['en', 'ru'].map(lang => ensure(dir, lang, noop)));
    assert.deepEqual(requests, ['tinyasr.wasm', 'silero_vad.onnx.gz', 'en-ru-uk.tzf.gz']);
    assert.equal(installed(dir, 'ru'), true);
    assert.equal(installed(dir, 'auto'), false);
    await ensure(dir, 'auto', noop);
    assert.equal(requests.length, 10);
    for (const language of ['auto', 'en', 'ru', 'sr', 'de', 'fr', 'es']) assert.ok(installed(dir, language));
});
