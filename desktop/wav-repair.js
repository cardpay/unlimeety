'use strict';

const fs = require('fs');
const path = require('path');

const MAX_CHUNKS = 128;
const MAX_RIFF_SIZE = 0xffffffff;
const PCM = 1;

function readExact(fd, length, position) {
    const buffer = Buffer.alloc(length);
    return fs.readSync(fd, buffer, 0, length, position) === length ? buffer : null;
}

function writeExact(fd, buffer, position) {
    for (let done = 0; done < buffer.length;) {
        const written = fs.writeSync(fd, buffer, done, buffer.length - done, position + done);
        if (!(written > 0)) throw Object.assign(new Error('Short write while repairing the WAV header'), { code: 'EIO' });
        done += written;
    }
}

function findUnfinalizedData(fd, size) {
    if (size < 12 || size - 8 > MAX_RIFF_SIZE) return null;
    const riff = readExact(fd, 12, 0);
    if (!riff || riff.toString('ascii', 0, 4) !== 'RIFF' || riff.toString('ascii', 8, 12) !== 'WAVE') return null;
    const riffSize = riff.readUInt32LE(4);

    let blockAlign = 0;
    for (let offset = 12, chunks = 0; offset + 8 <= size && chunks < MAX_CHUNKS; chunks++) {
        const header = readExact(fd, 8, offset);
        if (!header) return null;
        const id = header.toString('ascii', 0, 4);
        const length = header.readUInt32LE(4);
        const body = offset + 8;
        if (id === 'data') {
            if (!blockAlign || riffSize !== body - 8) return null;
            const available = size - body;
            const dataBytes = available - (available % blockAlign);
            return dataBytes > 0 ? { dataSizeOffset: offset + 4, dataBytes } : null;
        }
        if (body + length > size) return null;
        if (id === 'fmt ') {
            if (length < 16) return null;
            const fmt = readExact(fd, 16, body);
            if (!fmt || fmt.readUInt16LE(0) !== PCM) return null;
            blockAlign = fmt.readUInt16LE(12);
        }
        offset = body + length + (length % 2);
    }
    return null;
}

function inspect(fd) {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) return { stat, found: null };
    return { stat, found: findUnfinalizedData(fd, stat.size) };
}

function repairUnfinalizedWav(filePath, recordingsDir) {
    if (fs.realpathSync(path.dirname(filePath)) !== fs.realpathSync(recordingsDir)) return false;
    const { O_RDONLY, O_RDWR, O_NOFOLLOW } = fs.constants;

    let probe;
    const reader = fs.openSync(filePath, O_RDONLY | O_NOFOLLOW);
    try { probe = inspect(reader); } finally { fs.closeSync(reader); }
    if (!probe.found) return false;

    const writer = fs.openSync(filePath, O_RDWR | O_NOFOLLOW);
    try {
        const { stat, found } = inspect(writer);
        if (stat.dev !== probe.stat.dev || stat.ino !== probe.stat.ino || !found) return false;
        const field = Buffer.alloc(4);
        field.writeUInt32LE(found.dataBytes, 0);
        writeExact(writer, field, found.dataSizeOffset);
        field.writeUInt32LE(stat.size - 8, 0);
        writeExact(writer, field, 4);
        fs.fsyncSync(writer);
    } finally {
        fs.closeSync(writer);
    }
    return true;
}

module.exports = { repairUnfinalizedWav };
