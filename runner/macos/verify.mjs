import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const options = process.argv.slice(2);
const packageFile = options[options.indexOf('--package') + 1];
const arch = options[options.indexOf('--arch') + 1];
assert.ok(options.includes('--package') && packageFile && isAbsolute(packageFile), 'Indica --package con la ruta absoluta al instalador.');
assert.ok(options.includes('--arch') && ['arm64', 'x64'].includes(arch), 'Indica --arch arm64 o x64.');
assert.equal(process.platform, 'darwin');
assert.equal(process.arch, arch);

const temporary = await mkdtemp(join(tmpdir(), 'savia-console-package-'));
const code = 'a'.repeat(64);
const token = 'fixture-only-macos-console-token';
const runnerId = 'fixture-macos-console';
const lease = 'fixture-macos-console-lease';
let pairing;
let heartbeat = false;
let claimed;
let completion;
const server = createServer(async (request, response) => {
  try {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {};
    response.setHeader('content-type', 'application/json');
    if (request.url === '/api/runners/pair' && body.code === code) {
      pairing = body;
      response.end(JSON.stringify({ runner: { id: runnerId }, token }));
      return;
    }
    if (request.headers.authorization !== `Bearer ${token}`) {
      response.writeHead(401).end('{}');
      return;
    }
    if (request.url === '/api/runners/heartbeat') heartbeat = true;
    if (request.url === '/api/runner/jobs/console-package/complete') completion = body;
    if (request.url === '/api/runner/jobs/claim') {
      claimed = body.kinds;
      response.end(JSON.stringify({
        job: {
          id: 'console-package',
          projectId: 'fixture-project',
          kind: 'economic-offer.calculate',
          payload: { draft: { items: [{ id: 'line', name: 'Prueba', quantity: '2', price: '5', rate: '19' }] } },
        },
        lease,
      }));
      return;
    }
    response.end('{}');
  } catch {
    response.writeHead(400).end('{}');
  }
});

try {
  const expanded = join(temporary, 'package');
  await execute('/usr/sbin/pkgutil', ['--expand-full', packageFile, expanded], { timeout: 300_000 });
  const commandPackage = join(expanded, 'command.pkg');
  const runtimePackage = join(expanded, 'runtime.pkg');
  const [commandMetadata, runtimeMetadata] = await Promise.all([
    readFile(join(commandPackage, 'PackageInfo'), 'utf8'),
    readFile(join(runtimePackage, 'PackageInfo'), 'utf8'),
  ]);
  assert.match(commandMetadata, /identifier="com\.savia\.runner\.console\.command"/);
  assert.match(commandMetadata, /install-location="\/usr\/local\/bin"/);
  assert.match(runtimeMetadata, /identifier="com\.savia\.runner\.console"/);
  assert.match(runtimeMetadata, /install-location="\/usr\/local\/lib\/savia-runner"/);
  const install = join(temporary, 'install');
  const wrapper = join(install, 'bin', 'savia-runner');
  const bundle = join(install, 'lib', 'savia-runner');
  await mkdir(join(install, 'lib'), { recursive: true });
  await rename(join(commandPackage, 'Payload'), join(install, 'bin'));
  await rename(join(runtimePackage, 'Payload'), bundle);
  const manifest = JSON.parse(await readFile(join(bundle, 'manifest.json'), 'utf8'));
  assert.equal(manifest.arch, arch);

  const home = join(temporary, 'Usuario Savia');
  const existingConfig = join(home, '.savia', 'runner.json');
  await mkdir(join(home, '.savia'), { recursive: true });
  await writeFile(existingConfig, 'configuración del runner previo');
  const env = { HOME: home, PATH: '/usr/bin:/bin', TMPDIR: temporary, XDG_DATA_HOME: home, XDG_STATE_HOME: home };
  const run = (args, input) => {
    const command = execute(wrapper, args, { cwd: home, env, timeout: 30_000 });
    if (input !== undefined) {
      command.child.stdin.on('error', () => {});
      command.child.stdin.end(input);
    }
    return command;
  };

  assert.match((await run(['--help'])).stdout, /savia-runner/);
  const unpaired = await run(['doctor']);
  assert.match(unpaired.stdout, /aún no emparejado/);
  assert.doesNotMatch(unpaired.stdout, /^ERROR:/m);

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  const paired = await run(['pair', '--server', url, '--name', 'Savia Consola prueba'], `${code}\n`);
  assert.equal(pairing.name, 'Savia Consola prueba');
  assert.doesNotMatch(paired.stdout + paired.stderr, new RegExp(token));
  const config = join(home, 'Library', 'Application Support', 'Savia Runner', 'runner.json');
  assert.equal(JSON.parse(await readFile(config, 'utf8')).runnerId, runnerId);
  assert.equal((await stat(config)).mode & 0o777, 0o600);
  assert.equal(await readFile(existingConfig, 'utf8'), 'configuración del runner previo');

  await run(['heartbeat']);
  assert.ok(heartbeat, 'La conexión debe usar la identidad del instalador de consola.');
  await run(['run-once']);
  assert.ok(claimed.includes('economic-offer.calculate'));
  assert.ok(claimed.includes('technical-plan.export-word'));
  assert.ok(!claimed.includes('secop.import-zip'));
  assert.equal(completion?.status, 'succeeded');
  assert.equal(completion.result.total, '11.90');
  console.log(`OK: instalador macOS ${arch}, diagnóstico, emparejamiento separado y ejecución de un trabajo.`);
} finally {
  await new Promise(resolve => server.close(resolve));
  await rm(temporary, { recursive: true, force: true });
}
