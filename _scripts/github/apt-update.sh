#!/usr/bin/env bash
# Refreshes the apt package indexes on Ubuntu runners. Some runner images ship
# without the Ubuntu archive in their apt sources, which leaves only
# third-party repositories and fails every package install. Add the archive
# back when it is missing.
set -euo pipefail

sudo apt-get update

# shellcheck source=/dev/null
. /etc/os-release
codename="${VERSION_CODENAME:?}"

# Read all targets first: grep exiting early would fail the pipeline.
# shellcheck disable=SC2016 # apt expands the $(FIELD) placeholders.
targets="$(apt-get indextargets --format '$(ORIGIN) $(SUITE) $(COMPONENT)')"
if grep --quiet --line-regexp "Ubuntu ${codename} universe" <<< "$targets"; then
  exit 0
fi

case "$(dpkg --print-architecture)" in
  amd64 | i386)
    archive=http://archive.ubuntu.com/ubuntu/
    security=http://security.ubuntu.com/ubuntu/
    ;;
  *)
    archive=http://ports.ubuntu.com/ubuntu-ports/
    security=$archive
    ;;
esac

echo "::warning::The runner's apt sources lack the Ubuntu ${codename} archive. Adding ${archive}."

sudo tee /etc/apt/sources.list.d/ubuntu-archive.sources >/dev/null <<EOF
Types: deb
URIs: ${archive}
Suites: ${codename} ${codename}-updates ${codename}-backports
Components: main restricted universe multiverse
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg

Types: deb
URIs: ${security}
Suites: ${codename}-security
Components: main restricted universe multiverse
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg
EOF

sudo apt-get update
