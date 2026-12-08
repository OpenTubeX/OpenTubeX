# shellcheck shell=sh
# Appended to electron-builder's default package script by linuxPackageScripts.mjs.
# Purging the package removes the APT repository that it added.
if [ "$1" = purge ] && grep -qsF /etc/apt/keyrings/opentubex-archive-keyring.asc /etc/apt/sources.list.d/opentubex.sources; then
  rm -f /etc/apt/sources.list.d/opentubex.sources /etc/apt/keyrings/opentubex-archive-keyring.asc
fi
