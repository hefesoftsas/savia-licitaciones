import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { getMacConsoleInstaller } from './runner-console-installer.ts';

test('el enlace y el comando apuntan al mismo paquete verificado para cada Mac', () => {
  for (const [arch, digest] of [
    ['arm64', 'd489433459412ad5b08782147f413c848271f685c71616cdca7f6b7ef8357711'],
    ['x64', 'bd5169a5b5b27a6043dddadfd9e3e14e11a57494470f72b062008485722545d2'],
  ]) {
    const { downloadUrl, command } = getMacConsoleInstaller(arch);
    assert.equal(downloadUrl, `https://github.com/hefesoftsas/savia-licitaciones/releases/download/runner-console-v0.1.0/Savia-Runner-Consola-0.1.0-mac-${arch}.pkg`);
    assert.ok(command.includes(downloadUrl));
    assert.ok(command.includes(digest));
    const bash = spawnSync('bash', ['-n'], { input: command, encoding: 'utf8' });
    assert.equal(bash.status, 0, bash.stderr);
  }
});

test('el comando no ejecuta el instalador cuando la descarga no coincide con el SHA-256', () => {
  const directory = mkdtempSync(join(tmpdir(), 'savia-console-command-'));
  const downloads = join(directory, 'downloads');
  try {
    mkdirSync(downloads);
    writeFileSync(join(directory, 'curl'), '#!/bin/sh\nwhile [ "$1" != --output ]; do shift; done\nprintf "corrupt package" > "$2"\n', { mode: 0o755 });
    writeFileSync(join(directory, 'sudo'), '#!/bin/sh\necho installer-invoked\n', { mode: 0o755 });
    const { command } = getMacConsoleInstaller('arm64');
    const result = spawnSync('bash', [], {
      input: command,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${directory}:${process.env.PATH}`, TMPDIR: downloads },
    });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /\.pkg: FAILED/);
    assert.doesNotMatch(result.stdout, /installer-invoked/);
    assert.deepEqual(readdirSync(downloads), []);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
