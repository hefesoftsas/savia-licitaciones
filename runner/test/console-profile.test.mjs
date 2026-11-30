import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { hostname, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));

async function createHome(t) {
  const home = await mkdtemp(join(tmpdir(), 'savia-console-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, SAVIA_RUNNER_PROFILE: 'console' };
  delete env.SAVIA_CF_ACCESS_CLIENT_ID;
  delete env.SAVIA_CF_ACCESS_CLIENT_SECRET;
  return { home, env, config: join(home, 'Library', 'Application Support', 'Savia Runner', 'runner.json') };
}

async function startApi(t, handle) {
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const [status, payload] = handle(request.url, body ? JSON.parse(body) : undefined);
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(payload));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  return `http://127.0.0.1:${server.address().port}`;
}

function runCli(env, args, input) {
  const child = spawn(process.execPath, [cli, ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  child.stdin.end(input);
  const exit = once(child, 'close').then(([status]) => ({ status, output }));
  return { child, exit };
}

test('el perfil de consola crea un emparejamiento separado y acepta --config', { timeout: 10_000 }, async t => {
  const { home, env, config } = await createHome(t);
  const legacyConfig = join(home, '.savia', 'runner.json');
  const existing = { server: 'https://savia.example', runnerId: 'connector', token: 'legacy-token' };
  await mkdir(dirname(legacyConfig));
  await writeFile(legacyConfig, JSON.stringify(existing));

  const names = [];
  const server = await startApi(t, (path, body) => {
    if (path !== '/api/runners/pair') return [404, {}];
    names.push(body.name);
    return [201, { runner: { id: 'console-' + names.length }, token: 'console-token' }];
  });
  const code = 'a'.repeat(64) + '\n';
  const first = await runCli(env, ['pair', '--server', server], code).exit;
  assert.equal(first.status, 0, first.output);
  assert.deepEqual(JSON.parse(await readFile(legacyConfig, 'utf8')), existing);
  assert.equal(JSON.parse(await readFile(config, 'utf8')).runnerId, 'console-1');

  const customConfig = join(home, 'configured', 'runner.json');
  const second = await runCli(env, ['pair', '--server', server, '--name', 'Equipo de pruebas', '--config', customConfig], code).exit;
  assert.equal(second.status, 0, second.output);
  assert.equal(JSON.parse(await readFile(customConfig, 'utf8')).runnerId, 'console-2');
  assert.deepEqual(names, [hostname().slice(0, 110) + ' (consola)', 'Equipo de pruebas']);
});

test('el diagnóstico distingue la configuración de consola ausente de una inválida', async t => {
  const { env, config } = await createHome(t);
  const doctor = () => spawnSync(process.execPath, [cli, 'doctor'], { env, encoding: 'utf8' });
  const unpaired = doctor();
  assert.match(unpaired.stdout, /^AVISO: Runner aún no emparejado\.$/m);

  await mkdir(dirname(config), { recursive: true });
  await writeFile(config, '{');
  const invalid = doctor();
  assert.equal(invalid.status, 1);
  assert.match(invalid.stdout, /^ERROR: Configuración de emparejamiento no válida\.$/m);
});

test('la ayuda de consola muestra las operaciones y sale correctamente', async t => {
  const { env } = await createHome(t);
  const result = await runCli(env, ['--help']).exit;
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /savia-runner pair/);
  assert.match(result.output, /savia-runner service-install/);
});

test('la consola puede retirar el LaunchAgent con un emparejamiento dañado', {
  skip: process.platform !== 'darwin',
}, async t => {
  const { home, env, config } = await createHome(t);
  const service = join(home, 'Library', 'LaunchAgents', 'com.savia.runner.console.plist');
  const executable = join(home, 'bin', 'launchctl');
  await mkdir(dirname(config), { recursive: true });
  await mkdir(dirname(service), { recursive: true });
  await mkdir(dirname(executable));
  await writeFile(config, '{');
  await writeFile(service, '<!-- Savia runner console user service; managed by Savia -->');
  await writeFile(executable, '#!/bin/sh\n[ "$1" = bootout ]\n', { mode: 0o755 });
  env.PATH = `${dirname(executable)}:${env.PATH}`;

  const result = await runCli(env, ['service-remove']).exit;
  assert.equal(result.status, 0, result.output);
  await assert.rejects(readFile(service), { code: 'ENOENT' });
  assert.equal(await readFile(config, 'utf8'), '{');
});

test('la consola entrega actividad a Savia sin reclamar descargas SECOP ni mostrar el protocolo', { timeout: 15_000 }, async t => {
  const { env, config } = await createHome(t);
  const claims = [];
  const events = [];
  let finish;
  const finished = new Promise(resolve => { finish = resolve; });
  const server = await startApi(t, (path, body) => {
    if (path === '/api/runners/heartbeat') return [200, { ok: true, maxAgents: 1 }];
    if (path === '/api/runner/config') return [200, {}];
    if (path === '/api/runner/jobs/claim') {
      claims.push(body.kinds);
      if (claims.length > 1) return [200, { job: null, pollAfterMs: 10_000 }];
      return [200, {
        job: { id: 'job-1', projectId: 'project-1', kind: 'economic-offer.calculate', payload: { draft: { items: [] } } },
        lease: 'b'.repeat(64), leaseDurationMs: 60_000,
      }];
    }
    if (path === '/api/runner/jobs/job-1/renew') {
      events.push(...(body.events ?? []));
      return [200, { ok: true }];
    }
    if (path === '/api/runner/jobs/job-1/complete') {
      finish(body);
      return [200, { ok: true }];
    }
    return [404, {}];
  });
  await mkdir(dirname(config), { recursive: true });
  await writeFile(config, JSON.stringify({ server, runnerId: 'console', token: 'fixture-token' }));

  const { child, exit } = runCli(env, ['run', '--config', config]);
  t.after(() => child.kill('SIGKILL'));
  const result = await Promise.race([finished, exit]);
  assert.equal(result.status, 'succeeded', result.output);
  child.kill('SIGTERM');
  const stopped = await exit;
  assert.equal(stopped.status, 0, stopped.output);
  assert.ok(claims.every(kinds => kinds.includes('economic-offer.calculate') && !kinds.includes('secop.import-zip')));
  assert.ok(events.some(event => event.code === 'job.succeeded'));
  assert.match(stopped.output, /Tarea succeeded/);
  assert.doesNotMatch(stopped.output, /savia-activity/);
});
