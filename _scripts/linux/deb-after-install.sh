# shellcheck shell=sh
# Appended to electron-builder's default package script by linuxPackageScripts.mjs.
# A package installed from a downloaded file adds the signed OpenTubeX APT
# repository, so APT updates it like a package installed from the repository.
# Only new installations add it: an existing installation without it was set up
# that way on purpose, and APT installations already have the repository.
# Existing files, for example for a mirror, are never replaced.
opentubex_sources=/etc/apt/sources.list.d/opentubex.sources
opentubex_keyring=/etc/apt/keyrings/opentubex-archive-keyring.asc

opentubex_write_keyring() {
  install -d -m 0755 /etc/apt/keyrings
  cat > "$opentubex_keyring" <<'OPENTUBEX_KEYRING'
@ARCHIVE_KEYRING@
OPENTUBEX_KEYRING
  chmod 0644 "$opentubex_keyring"
}

if [ "$1" = configure ] && [ -d /etc/apt/sources.list.d ]; then
  if grep -qsF "$opentubex_keyring" "$opentubex_sources"; then
    # Updates replace the key, for example after its expiry date was extended.
    opentubex_write_keyring || true
  elif [ -z "$2" ] && [ ! -e "$opentubex_sources" ] && [ ! -e "$opentubex_keyring" ] &&
    ! grep -rqsF apt.opentubex.org /etc/apt/sources.list /etc/apt/sources.list.d; then
    opentubex_write_keyring && cat > "$opentubex_sources" <<OPENTUBEX_SOURCES || true
Types: deb
URIs: https://apt.opentubex.org
Suites: @SUITE@
Components: main
Architectures: $(dpkg --print-architecture)
Signed-By: $opentubex_keyring
OPENTUBEX_SOURCES
  fi
fi
