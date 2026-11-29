const version = '0.1.0';
const checksums = {
  arm64: 'd489433459412ad5b08782147f413c848271f685c71616cdca7f6b7ef8357711',
  x64: 'bd5169a5b5b27a6043dddadfd9e3e14e11a57494470f72b062008485722545d2',
};

export function getMacConsoleInstaller(arch: keyof typeof checksums) {
  const packageName = `Savia-Runner-Consola-${version}-mac-${arch}.pkg`;
  const downloadUrl = `https://github.com/hefesoftsas/savia-licitaciones/releases/download/runner-console-v${version}/${packageName}`;
  const command = `(
  set -eu
  workdir="$(mktemp -d)"
  package='${packageName}'
  trap 'rm -f "$workdir/$package"; rmdir "$workdir"' EXIT
  cd "$workdir"
  curl --fail --location --retry 2 --output "$package" \\
    '${downloadUrl}'
  printf '%s  %s\\n' '${checksums[arch]}' "$package" | shasum -a 256 -c -
  sudo /usr/sbin/installer -pkg "$package" -target /
)`;
  return { downloadUrl, command };
}
