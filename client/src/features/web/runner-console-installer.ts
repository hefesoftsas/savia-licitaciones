const version = '0.1.1';
const checksums = {
  arm64: 'a27f196d3bb4e00b916860e6b99d86ca3ca8fdc7453421a14a90a1c5625f1457',
  x64: '810eef29b802ffc8635df0356a5d91ae26650bfabebef882d3e2e2935537aedd',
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
