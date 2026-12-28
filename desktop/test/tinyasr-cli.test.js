'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function run(dir, language, input = Buffer.alloc(0)) {
    const cli = process.env.TINYASR_CLI;
    const args = cli ? [dir, language] : [path.join(__dirname, '../tinyasr-cli.js'), dir, language];
    return spawnSync(cli || process.execPath, args, {
        input, encoding: 'utf8',
    });
}

test('TinyASR CLI rejects unknown languages and untrusted engine bytes before decoding', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tinyasr-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.writeFileSync(path.join(dir, 'tinyasr.wasm'), 'corrupt');
    for (const [language, message] of [['../en', /language/], ['en', /checksum mismatch/]]) {
        const result = run(dir, language);
        assert.equal(result.status, 1);
        assert.match(result.stderr, message);
        assert.equal(result.stdout, '');
    }
});

// Optional offline integration check with English 16 kHz mono Float32 speech.
const { TINYASR_MODELS, TINYASR_EN_PCM } = process.env;
test('TinyASR CLI auto-detects English after silence and preserves absolute time', {
    skip: !TINYASR_MODELS || !TINYASR_EN_PCM,
}, () => {
    const pcm = fs.readFileSync(TINYASR_EN_PCM);
    const input = Buffer.concat([Buffer.alloc(10 * 16000 * 4), pcm]);
    const result = run(TINYASR_MODELS, 'auto', input);
    assert.equal(result.status, 0, result.stderr);
    const { language, segments } = JSON.parse(result.stdout);
    assert.equal(language, 'en');
    assert.ok(segments.length);
    assert.ok(segments.every(s => s.text.trim() && s.start >= 10 && s.end >= s.start));
    const truncated = run(TINYASR_MODELS, 'en', pcm.subarray(1));
    assert.equal(truncated.status, 1);
    assert.match(truncated.stderr, /Truncated/);
});
