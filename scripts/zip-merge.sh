#!/usr/bin/env bash
# Merge Claude's newest zip from ~/Downloads into this repo, from the terminal.
#
#   bash /home/freddielite/Projects/focus-tracker-fixed/focus-tracker/scripts/zip-merge.sh
#
# It finds the newest focus-tracker-full*.zip in ~/Downloads (so "(1)" names
# are fine), unzips it to a temporary folder, copies it over this repo with
# rsync (adds and replaces files, never deletes any, and leaves .git,
# node_modules and google-services.json alone), then shows git's view of what
# changed so you can check it against Claude's list before committing.
# Nothing is committed or pushed here. The zip is renamed afterwards so it
# can't be merged twice.
set -euo pipefail

# The repo is wherever this script lives, so it keeps working if the project
# folder moves again.
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DOWNLOADS="${FOCUS_DOWNLOADS:-$HOME/Downloads}"

if [ ! -d "$REPO/.git" ]; then
  echo "Stopping: $REPO has no .git, so it isn't the repo." >&2
  exit 1
fi

ZIP="$(ls -t "$DOWNLOADS"/focus-tracker-full*.zip 2>/dev/null | head -1 || true)"
if [ -z "$ZIP" ]; then
  echo "Stopping: no focus-tracker-full*.zip in $DOWNLOADS. Download Claude's zip first." >&2
  exit 1
fi
echo "Repo: $REPO"
echo "Zip:  $ZIP"

# An old zip is usually a mistake (the new download didn't save).
if [ -n "$(find "$ZIP" -mmin +90)" ]; then
  echo "Warning: that zip is more than 90 minutes old. If it isn't the one you just downloaded, say no." >&2
  read -r -p "Merge it anyway? [y/N] " answer
  case "$answer" in y | Y | yes) ;; *) echo "Stopped."; exit 1 ;; esac
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
unzip -q "$ZIP" -d "$TMP"
if [ ! -d "$TMP/focus-tracker" ]; then
  echo "Stopping: the zip has no focus-tracker folder, so it isn't Claude's project zip." >&2
  exit 1
fi

rsync -a --exclude .git --exclude node_modules --exclude google-services.json "$TMP/focus-tracker/" "$REPO/"

echo
echo "=== What changed (M = changed file, ?? = new file) ==="
git -C "$REPO" status --short
echo
echo "=== Size of the change ==="
git -C "$REPO" --no-pager diff --stat | tail -n 1

if git -C "$REPO" status --short | grep -q "google-services.json"; then
  echo
  echo "STOP: google-services.json shows up as changed. Do not commit. Tell Claude." >&2
fi

# This merge never deletes. Files that are in the repo but not in the zip may be
# left over from an older version (some broke GitHub's checks in Dec 2026).
LEFT="$(git -C "$REPO" -c core.quotepath=off ls-files | while IFS= read -r f; do
  if [ -e "$REPO/$f" ] && [ ! -e "$TMP/focus-tracker/$f" ]; then echo "  $f"; fi
done)"
if [ -n "$LEFT" ]; then
  echo
  echo "=== In your repo but not in Claude's zip (nothing was deleted) ==="
  echo "$LEFT"
  echo "Send this list to Claude if it didn't mention these files."
fi

# Rename, so the same zip can't be merged again by accident. (To undo: rename it back.)
mv "$ZIP" "$(dirname "$ZIP")/merged-$(date +%Y%m%d-%H%M%S)-$(basename "$ZIP")"

echo
echo "Next: compare the list above with Claude's. Any other changed file means the zip carried an"
echo "older copy: restore it with  git -C \"$REPO\" checkout -- <path>  and tell Claude."
echo "Then push:  cd \"$REPO\" && git add -A && git commit -m \"<message>\" && git push"
