#!/usr/bin/env bash
# Resets a branch to a commit and adds one with the given files through the
# GitHub API, which signs it. The base commit must exist in the repository.
# Usage: GH_TOKEN=... create-signed-commit.sh REPOSITORY BRANCH BASE_SHA HEADLINE PATH=FILE...
set -euo pipefail

repository="$1" branch="$2" base_sha="$3" headline="$4"
shift 4

if gh api "repos/${repository}/git/ref/heads/${branch}" >/dev/null 2>&1; then
  gh api --method PATCH "repos/${repository}/git/refs/heads/${branch}" -f "sha=${base_sha}" -F force=true >/dev/null
else
  gh api --method POST "repos/${repository}/git/refs" -f "ref=refs/heads/${branch}" -f "sha=${base_sha}" >/dev/null
fi

commit_sha="$(
  for file in "$@"; do
    jq --null-input --arg path "${file%%=*}" --rawfile contents "${file#*=}" '{ path: $path, contents: ($contents | @base64) }' || exit 1
  done | jq --slurp --arg repository "$repository" --arg branch "$branch" --arg base_sha "$base_sha" --arg headline "$headline" '{
    query: "mutation($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }",
    variables: {
      input: {
        branch: { repositoryNameWithOwner: $repository, branchName: $branch },
        expectedHeadOid: $base_sha,
        fileChanges: { additions: . },
        message: { headline: $headline }
      }
    }
  }' | gh api graphql --input - --jq .data.createCommitOnBranch.commit.oid
)"

# Fail instead of opening a pull request with an unsigned commit.
if [[ "$(gh api "repos/${repository}/commits/${commit_sha}" --jq .commit.verification.verified)" != true ]]; then
  echo "::error::GitHub did not report ${repository}@${commit_sha} as signed."
  exit 1
fi
