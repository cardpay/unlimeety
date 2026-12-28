#!/usr/bin/env node
// Usage: node tinyasr-cli.js MODEL_DIR LANGUAGE < mono-16k.f32le
// One process per input. The WebAssembly instance owns all buffers until exit.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');
const { createHash } = require('node:crypto');

const packs = {
    en: 'en-ru-uk', ru: 'en-ru-uk', sr: 'bg-sr-hr-bs-sl-mk',
    es: 'en-es-it-pt', de: 'fr-de', fr: 'fr-de',
};

function transcribe(dir, language) {
    if (!dir || (language !== 'auto' && !Object.hasOwn(packs, language))) {
        throw new Error('Expected MODEL_DIR and a language (auto, en, ru, sr, es, de, fr)');
    }
    const wasm = fs.readFileSync(path.join(dir, 'tinyasr.wasm'));
    if (createHash('sha256').update(wasm).digest('hex') !== 'feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7') {
        throw new Error('TinyASR engine checksum mismatch');
    }
    const api = new WebAssembly.Instance(new WebAssembly.Module(wasm), {
        env: { now: () => performance.now() / 1000 },
    }).exports;
    const alloc = api.tinyasr_alloc;
    function put(bytes) {
        const ptr = alloc(bytes.length);
        new Uint8Array(api.memory.buffer, ptr, bytes.length).set(bytes);
        return ptr;
    }
    function asset(name) {
        const raw = gunzipSync(fs.readFileSync(path.join(dir, name)), { maxOutputLength: 64 * 1024 * 1024 });
        return [put(raw), raw.length];
    }
    function string(ptr) {
        const bytes = Buffer.from(api.memory.buffer);
        return bytes.toString('utf8', ptr, bytes.indexOf(0, ptr));
    }

    const vad = asset('silero_vad.onnx.gz');
    const err = alloc(512);
    const buffer = Buffer.alloc(16000 * 4 * 10);
    const pcm = alloc(buffer.length);
    const segments = [];
    let file;
    let offset = 0;
    let detector, candidates;
    if (language === 'auto') {
        detector = api.tinylid_load(...asset('tinylid.bin.gz'));
        if (!detector || api.tinylid_set_vad(detector, ...vad) !== 0) throw new Error('Cannot initialize TinyLID');
        candidates = put(Buffer.from(Object.keys(packs).join(',') + '\0'));
    }

    function drain() {
        let ptr;
        while ((ptr = api.tinyasr_file_next(file))) {
            // Split sentences and longer pauses so each can be labelled by speaker.
            for (const word of JSON.parse(string(ptr))) {
                const start = offset + word.start;
                const end = offset + word.end;
                const last = segments.at(-1);
                if (!last || start - last.end >= 0.8 || /[.!?…]$/.test(last.text)) {
                    segments.push({ start, end, text: word.text });
                } else {
                    last.text += ' ' + word.text;
                    last.end = end;
                }
            }
        }
    }

    while (true) {
        let bytes = 0;
        while (bytes < buffer.length) {
            const count = fs.readSync(0, buffer, bytes, buffer.length - bytes);
            if (!count) break;
            bytes += count;
        }
        if (!bytes) break;
        if (bytes % 4) throw new Error('Truncated Float32 input');
        const samples = bytes / 4;
        new Uint8Array(api.memory.buffer, pcm, bytes).set(buffer.subarray(0, bytes));
        if (language === 'auto') {
            const status = api.tinylid_detect(detector, pcm, samples, candidates, err, 512, 0);
            if (status < 0) throw new Error('Language detection failed');
            if (!status) {
                offset += samples / 16000;
                continue;
            }
            language = string(err);
        }
        if (!file) {
            const model = api.tinyasr_load(...asset(packs[language] + '.tzf.gz'), ...vad, err, 512);
            if (!model) throw new Error(string(err));
            file = api.tinyasr_file_new(model, put(Buffer.from(language + '\0')), 4, err, 512);
            if (!file) throw new Error(string(err));
        }
        api.tinyasr_file_push(file, pcm, samples);
        drain();
    }
    if (file) {
        api.tinyasr_file_finish(file);
        drain();
    }
    return { language, segments };
}

try {
    console.log(JSON.stringify(transcribe(process.argv[2], process.argv[3])));
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
