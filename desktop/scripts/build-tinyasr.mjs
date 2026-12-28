import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { downloadPinnedArchive } from '../local-llm/runner-download.mjs';

// The packaged app disables Electron's RunAsNode fuse. Use a self-contained
// arm64 runtime so the CLI never depends on Homebrew or a system Node install.
const version = 'v26.15.1';
const name = `node-${version}-darwin-arm64`;
const work = mkdtempSync(join(tmpdir(), 'tinyasr-build-'));
const archive = join(work, 'node.tar.gz');
const config = join(work, 'sea.json');
const output = 'out/tinyasr-cli';
try {
    await downloadPinnedArchive({
        url: new URL(`https://nodejs.org/dist/${version}/${name}.tar.gz`),
        target: archive,
        approvedHosts: new Set(['nodejs.org']),
        expectedSha256: '61736b6519adcc3142aba5a7cffe0763cd750f96b58a27ea4c95f109d9fe6515',
    });
    execFileSync('tar', ['-xzf', archive, '-C', work, name + '/bin/node', name + '/LICENSE']);
    mkdirSync('out', { recursive: true });
    copyFileSync(join(work, name, 'LICENSE'), 'out/node-LICENSE.txt');
    writeFileSync(config, JSON.stringify({
        main: 'tinyasr-cli.js', output, execArgvExtension: 'none', disableExperimentalSEAWarning: true,
    }));
    execFileSync(join(work, name, 'bin/node'), ['--build-sea', config], { stdio: 'inherit' });
    execFileSync('codesign', ['--force', '--sign', 'Developer ID Application', '--options', 'runtime',
        '--entitlements', 'build/entitlements.tinyasr.plist', '--timestamp', output], { stdio: 'inherit' });
} finally {
    rmSync(work, { recursive: true, force: true });
}
