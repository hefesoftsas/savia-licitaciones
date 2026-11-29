import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {lstat, mkdir, mkdtemp, readFile, readlink, rename, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const builder = fileURLToPath(new URL('../macos/build.mjs', import.meta.url));
const mac = process.platform === 'darwin';

async function fixture(t, arch = process.arch) {
  const temporary = await mkdtemp(join(tmpdir(), 'savia-macos-package-'));
  t.after(() => rm(temporary, {recursive: true, force: true}));
  const bundle = join(temporary, 'Runner bundle');
  const output = join(temporary, 'Installer.pkg');
  const moduleDirectory = join(bundle, 'client/node_modules');
  await mkdir(join(moduleDirectory, '.pnpm'), {recursive: true});
  await mkdir(join(bundle, 'runner'));
  await writeFile(join(moduleDirectory, '.pnpm/fixture.txt'), 'bundled dependency');
  await symlink('.pnpm/fixture.txt', join(moduleDirectory, 'fixture.txt'));
  await writeFile(join(bundle, 'runner/cli.mjs'), `console.log(JSON.stringify({
    profile: process.env.SAVIA_RUNNER_PROFILE,
    argv: process.argv.slice(2),
  }));`);
  await writeFile(join(bundle, 'manifest.json'), JSON.stringify({format: 1, platform: 'darwin', arch}));
  await writeFile(join(bundle, 'README.md'), 'runner distribution');
  const args = [builder, '--bundle', bundle, '--output', output, '--version', '0.1.0'];
  return {args, temporary, bundle, output};
}

test('el paquete de macOS instala un comando de consola con su runtime y enlaces relativos', {
  skip: !mac || process.execPath.includes('/Cellar/'),
}, async (t) => {
  const {args, temporary, output} = await fixture(t);
  execFileSync(process.execPath, args, {timeout: 60_000});
  const expanded = join(temporary, 'expanded');
  execFileSync('/usr/sbin/pkgutil', ['--expand-full', output, expanded]);
  const command = join(expanded, 'command.pkg');
  const runtimePackage = join(expanded, 'runtime.pkg');
  const commandInfo = await readFile(join(command, 'PackageInfo'), 'utf8');
  const runtimeInfo = await readFile(join(runtimePackage, 'PackageInfo'), 'utf8');
  assert.match(commandInfo, /identifier="com\.savia\.runner\.console\.command"/);
  assert.match(commandInfo, /install-location="\/usr\/local\/bin"/);
  assert.match(runtimeInfo, /identifier="com\.savia\.runner\.console"/);
  assert.match(runtimeInfo, /install-location="\/usr\/local\/lib\/savia-runner"/);
  assert.match(runtimeInfo, /version="0\.1\.0"/);
  for (const component of [command, runtimePackage]) {
    await assert.rejects(lstat(join(component, 'Scripts')), {code: 'ENOENT'});
  }
  const nativeArchitecture = process.arch === 'arm64' ? 'arm64' : 'x86_64';
  const distribution = await readFile(join(expanded, 'Distribution'), 'utf8');
  assert.ok(distribution.includes(`hostArchitectures="${nativeArchitecture}"`));
  assert.match(distribution, /<os-version min="15\.0"\s*\/>/);

  const installed = join(temporary, 'usr/local');
  const wrapper = join(installed, 'bin/savia-runner');
  const runtime = join(installed, 'lib/savia-runner');
  await mkdir(join(installed, 'lib'), {recursive: true});
  await rename(join(command, 'Payload'), join(installed, 'bin'));
  await rename(join(runtimePackage, 'Payload'), runtime);
  assert.match(await readFile(join(runtime, 'LICENSE'), 'utf8'), /Business Source License/);
  assert.match(await readFile(join(runtime, 'NODE-LICENSE'), 'utf8'), /Node\.js/);
  assert.match(await readFile(join(runtime, 'README-consola.md'), 'utf8'), /savia-runner doctor/);
  const modules = join(runtime, 'client/node_modules');
  assert.equal((await lstat(wrapper)).mode & 0o777, 0o755);
  assert.equal((await lstat(join(runtime, 'bin/node'))).mode & 0o777, 0o755);
  assert.equal(await readlink(join(modules, 'fixture.txt')), '.pnpm/fixture.txt');
  assert.equal(await readFile(join(modules, 'fixture.txt'), 'utf8'), 'bundled dependency');
  const result = execFileSync(wrapper, ['doctor', 'texto con espacios 中文'], {
    cwd: temporary,
    encoding: 'utf8',
    env: {...process.env, SAVIA_RUNNER_PROFILE: 'desktop'},
  });
  assert.deepEqual(JSON.parse(result), {profile: 'console', argv: ['doctor', 'texto con espacios 中文']});
});

test('el empaquetador conserva un instalador existente', {skip: !mac}, async (t) => {
  const {args, output} = await fixture(t);
  await writeFile(output, 'instalador anterior');
  const result = spawnSync(process.execPath, args, {encoding: 'utf8', timeout: 10_000});
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /ya existe/);
  assert.equal(await readFile(output, 'utf8'), 'instalador anterior');
});

test('el empaquetador rechaza un bundle de otra arquitectura', {skip: !mac}, async (t) => {
  const otherArchitecture = process.arch === 'x64' ? 'arm64' : 'x64';
  const {args, output} = await fixture(t, otherArchitecture);
  const result = spawnSync(process.execPath, args, {encoding: 'utf8', timeout: 10_000});
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /misma plataforma y arquitectura/);
  await assert.rejects(lstat(output), {code: 'ENOENT'});
});
