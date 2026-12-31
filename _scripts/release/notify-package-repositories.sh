#!/usr/bin/env bash
# Tells the package repositories about a published release. Each one waits for
# its own files, so a missing file neither blocks nor delays the others.
# Usage: DISPATCH_TOKEN=... notify-package-repositories.sh TAG
set -euo pipefail

tag="$1"
directory="$(dirname "$0")"
logs="$(mktemp -d)"
trap 'rm -rf "$logs"' EXIT

# Pattern and number of the release files each repository uses
declare -A assets=(
  [apt]='[.]deb$ 2'
  [arch]='[.]deb$ 2'
  [aur]='[.]deb$ 2'
  # Without the alpha, which not every nightly has
  [fdroid]='^(?!opentubex-alpha-).*[.]apk$ 10'
  [flatpak]='-linux-(x64|arm64)-portable[.]zip$ 2'
  [homebrew-tap]='-mac-(x64|arm64)[.]zip$ 2'
  [rpm]='[.]rpm$ 2'
  [scoop-bucket]='-win-(x64|arm64)-portable[.]zip$ 2'
  [sidestore]='-ios-unsigned[.]ipa$ 1'
  [snap]='[.]deb$ 2'
)
if [[ "$tag" == *-nightly-* ]]; then
  payload=(-f event_type=opentubex-nightly -f "client_payload[version]=${tag#v}")
  # Builds nightly.opentubex.org/app/ from the tag. Users of that web app need
  # the nightly's extension.
  assets[nightly]='-local-api-extension[.]zip$ 1'
else
  payload=(-f event_type=opentubex-release)
  assets[nix]='([.]deb|-mac-(x64|arm64)[.]zip)$ 4'
fi

notify() {
  bash "$directory/wait-for-release-assets.sh" "tags/$tag" "${assets[$1]% *}" "${assets[$1]##* }"
  GH_TOKEN="$DISPATCH_TOKEN" gh api "repos/OpenTubeX/$1/dispatches" --method POST "${payload[@]}" -f "client_payload[tag]=$tag"
}

declare -A processes
for repository in "${!assets[@]}"; do
  notify "$repository" > "$logs/$repository" 2>&1 &
  processes[$repository]=$!
done

status=0
for repository in "${!processes[@]}"; do
  if wait "${processes[$repository]}"; then
    echo "Notified $repository."
  else
    echo "::error::Could not notify $repository."
    cat "$logs/$repository"
    status=1
  fi
done
exit "$status"
