#!/usr/bin/env bash
# Publish only the channel packages, without checking out the build branch.
set -euo pipefail
case "$1" in
  development) source_branch=rebuild/v2 ;;
  stable) source_branch=main ;;
  *) exit 2 ;;
esac
target="refs/heads/build/$1"
head=$(git rev-parse HEAD)
export GIT_INDEX_FILE="$(mktemp -d)/index"
git add -f artifacts/channel/{build.json,Updater.zip,Image-Collector.zip}
tree=$(git write-tree --prefix=artifacts/channel/)
parent=()
if [[ -n "$(git ls-remote origin "$target")" ]]; then
  git fetch --no-tags --depth=1 origin "$target"
  parent=(-p "$(git rev-parse FETCH_HEAD)")
fi
if [[ "$(git ls-remote origin "refs/heads/$source_branch" | cut -f1)" != "$head" ]]; then
  echo "Only the latest source commit can publish." >&2
  exit 1
fi
commit=$(git commit-tree "$tree" "${parent[@]}" -m "Build $1 from $head")
git push origin "$commit:$target"
