import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTests } from '@vscode/test-electron';

const version = process.argv[2];
if (version !== 'stable' && version !== '1.85.0') {
    console.error('Usage: node test/smoke/run.mjs <stable|1.85.0>');
    process.exit(1);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');
const workspaceDir = await mkdtemp(path.join(tmpdir(), 'chevron-smoke-'));

try {
    await runTests({
        version,
        extensionDevelopmentPath: repoRoot,
        extensionTestsPath: path.join(repoRoot, 'test', 'smoke', 'suite.cjs'),
        launchArgs: ['--disable-extensions', workspaceDir],
    });
} catch (error) {
    console.error(error);
    process.exit(1);
} finally {
    await rm(workspaceDir, { recursive: true, force: true });
}
