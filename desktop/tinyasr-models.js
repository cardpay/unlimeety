'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const downloader = require('./local-model-download');

const revision = '39021c5372df3d311c9968583c60331e03ab097b';
const assets = {
    'tinyasr.wasm': [885977, 'feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7'],
    'silero_vad.onnx.gz': [1936861, '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13'],
    'tinylid.bin.gz': [3878012, '3c5a84e8ef21c8245f07a9fe1f3ea2c0bf1366b2a2db7ecc26668d491ecf8e79'],
    'en-ru-uk.tzf.gz': [33400935, '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53'],
    'en-es-it-pt.tzf.gz': [32201841, '7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20'],
    'fr-de.tzf.gz': [32274593, 'bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226'],
    'bg-sr-hr-bs-sl-mk.tzf.gz': [36792926, '633afa5ce0d5f8395bf340c40d74135e8c688e9039d7a29b2f3793ceb1fe55a9'],
};

function files(language = 'auto') {
    if (language === 'auto') return Object.keys(assets);
    const packs = {
        en: 'en-ru-uk', ru: 'en-ru-uk', sr: 'bg-sr-hr-bs-sl-mk',
        es: 'en-es-it-pt', de: 'fr-de', fr: 'fr-de',
    };
    if (typeof language !== 'string' || !Object.hasOwn(packs, language)) throw new Error('Unsupported TinyASR language.');
    return ['tinyasr.wasm', 'silero_vad.onnx.gz', packs[language] + '.tzf.gz'];
}

function present(file, size) {
    try {
        const stat = fs.lstatSync(file);
        return stat.isFile() && stat.size === size;
    } catch { return false; }
}

function installed(dir, language) {
    return files(language).every(name => present(path.join(dir, name), assets[name][0]));
}

// Live, queued files and the picker may request the same asset concurrently.
const pending = new Map();
async function ensure(dir, language, progress, cancelled = () => false) {
    const names = files(language);
    fs.mkdirSync(dir, { recursive: true });
    const total = names.reduce((sum, name) => sum + assets[name][0], 0);
    let done = 0;
    for (const name of names) {
        if (cancelled()) throw new Error('Transcription canceled.');
        const destination = path.join(dir, name);
        const [expectedBytes, expectedSha256] = assets[name];
        if (!pending.has(destination)) {
            const prepare = async () => {
                if (present(destination, expectedBytes)) {
                    const bytes = await fs.promises.readFile(destination);
                    if (crypto.createHash('sha256').update(bytes).digest('hex') === expectedSha256) return;
                }
                const folder = name === 'tinyasr.wasm' ? 'web' : 'models';
                await downloader.downloadVerifiedArtifact({
                    url: new URL(`https://raw.githubusercontent.com/dkaraush/tinyasr/${revision}/${folder}/${name}`),
                    approvedHosts: new Set(['raw.githubusercontent.com']),
                    destination, expectedBytes, expectedSha256,
                    onRequest: req => req.setTimeout(30000, () => req.destroy(new Error('TinyASR download timed out.'))),
                    onProgress: pct => progress((done + expectedBytes * pct / 100) / total),
                });
            };
            pending.set(destination, prepare().finally(() => pending.delete(destination)));
        }
        await pending.get(destination);
        done += expectedBytes;
        progress(done / total);
    }
    if (cancelled()) throw new Error('Transcription canceled.');
}

module.exports = { revision, installed, ensure, busy: () => pending.size > 0 };
