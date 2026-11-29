import {execFileSync} from 'node:child_process';
import {constants} from 'node:fs';
import {access, chmod, copyFile, cp, link, lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, writeFile} from 'node:fs/promises';
import {basename, dirname, isAbsolute, join, relative, sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const packageId = 'com.savia.runner.console';
const nodeArchitecture = {arm64: 'arm64', x64: 'x86_64'}[process.arch];
if (process.platform !== 'darwin' || !nodeArchitecture) {
  throw new Error('Construye el instalador en macOS ARM64 o Intel con Node de la misma arquitectura.');
}

const options = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  const [key, value] = process.argv.slice(index, index + 2);
  if (!['--bundle', '--output', '--version', '--node'].includes(key) || !value || options.has(key)) {
    throw new Error('Usa --bundle RUTA --output ARCHIVO.pkg --version X.Y.Z y, si es necesario, --node RUTA.');
  }
  options.set(key, value);
}
const bundlePath = options.get('--bundle') ?? '';
const outputPath = options.get('--output') ?? '';
const version = options.get('--version') ?? '';
const nodePath = options.get('--node') ?? process.execPath;
if (![bundlePath, outputPath, nodePath].every(isAbsolute) || !outputPath.endsWith('.pkg') || !/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error('Indica rutas absolutas para --bundle, --output y --node, y una versión X.Y.Z.');
}

const bundle = await realpath(bundlePath);
const outputDirectory = await realpath(dirname(outputPath));
const output = join(outputDirectory, basename(outputPath));
const existing = await lstat(output).catch(error => {
  if (error.code !== 'ENOENT') throw error;
});
if (existing) throw new Error('El instalador de salida ya existe.');
if (outputDirectory === bundle || outputDirectory.startsWith(bundle + sep)) {
  throw new Error('La carpeta de salida debe estar fuera del bundle.');
}
const manifest = JSON.parse(await readFile(join(bundle, 'manifest.json'), 'utf8'));
if (manifest.format !== 1 || manifest.platform !== 'darwin' || manifest.arch !== process.arch) {
  throw new Error('El runner debe estar preparado en la misma plataforma y arquitectura.');
}

const executable = await realpath(nodePath);
const architecture = execFileSync('/usr/bin/lipo', ['-archs', executable], {encoding: 'utf8'}).trim();
const libraries = execFileSync('/usr/bin/otool', ['-L', executable], {encoding: 'utf8'}).split('\n').slice(1);
const linkedOutsideSystem = libraries.some(line => line.trim() && !/^\s*\/(usr\/lib|System\/Library)\//.test(line));
if (architecture !== nodeArchitecture || linkedOutsideSystem) {
  throw new Error(`Usa la distribución oficial de Node para ${nodeArchitecture}; Homebrew y otros runtimes con librerías externas no se pueden empaquetar.`);
}
const nodeVersion = execFileSync(executable, ['--version'], {encoding: 'utf8'}).trim();
const [, major, minor] = /^v(\d+)\.(\d+)\.\d+$/.exec(nodeVersion) ?? [];
if (!(Number(major) > 22 || (Number(major) === 22 && Number(minor) >= 13))) {
  throw new Error('Se requiere Node 22.13 o posterior para ejecutar el runner.');
}

async function verifyLinks(directory, boundary) {
  for (const entry of await readdir(directory, {withFileTypes: true})) {
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink()) {
      const target = await readlink(path);
      const destination = relative(boundary, await realpath(path));
      if (isAbsolute(target) || destination === '..' || destination.startsWith(`..${sep}`)) {
        throw new Error(`El enlace ${relative(boundary, path)} debe ser relativo e interno al runner.`);
      }
    } else if (entry.isDirectory()) {
      await verifyLinks(path, boundary);
    }
  }
}

const temporary = await mkdtemp(join(outputDirectory, '.savia-runner-console-'));
try {
  const commandDirectory = join(temporary, 'command');
  const runtime = join(temporary, 'runtime');
  await mkdir(commandDirectory);
  await mkdir(join(runtime, 'bin'), {recursive: true});
  const wrapper = join(commandDirectory, 'savia-runner');
  const bundledNode = join(runtime, 'bin/node');
  await copyFile(fileURLToPath(new URL('./savia-runner', import.meta.url)), wrapper);
  await copyFile(executable, bundledNode);
  await chmod(wrapper, 0o755);
  await chmod(bundledNode, 0o755);
  await copyFile(join(dirname(executable), '../LICENSE'), join(runtime, 'NODE-LICENSE'));
  await copyFile(fileURLToPath(new URL('../../LICENSE', import.meta.url)), join(runtime, 'LICENSE'));
  await copyFile(fileURLToPath(new URL('./README.md', import.meta.url)), join(runtime, 'README-consola.md'));
  for (const entry of ['client', 'runner', 'manifest.json', 'README.md']) {
    await cp(join(bundle, entry), join(runtime, entry), {recursive: true, verbatimSymlinks: true});
  }

  // Each component targets its own directory so shared parent directories are
  // not explicit payload entries with our ownership and permission settings.
  const commandPackage = join(temporary, 'command.pkg');
  const runtimePackage = join(temporary, 'runtime.pkg');
  const installerOptions = {stdio: 'inherit', timeout: 600_000};
  execFileSync('/usr/bin/pkgbuild', [
    '--root', commandDirectory, '--identifier', `${packageId}.command`, '--version', version,
    '--install-location', '/usr/local/bin', commandPackage,
  ], installerOptions);
  execFileSync('/usr/bin/pkgbuild', [
    '--root', runtime, '--identifier', packageId, '--version', version,
    '--install-location', '/usr/local/lib/savia-runner', runtimePackage,
  ], installerOptions);

  const requirements = join(temporary, 'requirements.plist');
  await writeFile(requirements, `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>arch</key><array><string>${nodeArchitecture}</string></array>
<key>os</key><array><string>15.0</string></array>
</dict></plist>
`);
  const archive = join(temporary, 'Savia Runner.pkg');
  execFileSync('/usr/bin/productbuild', [
    '--identifier', packageId, '--version', version, '--product', requirements,
    '--package', commandPackage, '--package', runtimePackage, archive,
  ], installerOptions);

  const expanded = join(temporary, 'expanded');
  execFileSync('/usr/sbin/pkgutil', ['--expand-full', archive, expanded], {timeout: 600_000});
  const installed = join(expanded, 'runtime.pkg/Payload');
  const installedNode = join(installed, 'bin/node');
  await access(join(expanded, 'command.pkg/Payload/savia-runner'), constants.X_OK);
  await access(join(installed, 'runner/cli.mjs'), constants.R_OK);
  await verifyLinks(installed, await realpath(installed));
  if (execFileSync(installedNode, ['--version'], {encoding: 'utf8'}).trim() !== nodeVersion) {
    throw new Error('El instalador no contiene el runtime de Node verificado.');
  }

  try {
    await link(archive, output);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('El instalador de salida ya existe.');
    throw error;
  }
  console.log(`Instalador de consola para macOS preparado en ${output}`);
} finally {
  await rm(temporary, {recursive: true, force: true});
}
