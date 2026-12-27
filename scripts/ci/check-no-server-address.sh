#!/usr/bin/env bash
# Fails when a tracked file holds a login with a numeric address (user@ followed by an IPv4 address).
# Server addresses are kept out of the repository: write <VM_HOST> instead.
# Loopback and private addresses are allowed.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

found=$(git grep -nIE '[A-Za-z0-9_-]+@([0-9]{1,3}\.){3}[0-9]{1,3}' -- . \
    | grep -vE '@(127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|0\.0\.0\.0)' \
    | cut -d: -f1,2 || true)
if [[ -n "$found" ]]; then
    echo "::error::A server address is written in a tracked file. Use <VM_HOST> instead:"
    echo "$found"          # file and line only: the log is public
    exit 1
fi
echo "ok: no login with a public address in tracked files"
