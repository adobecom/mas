#!/usr/bin/env bash
# Rebuild the web-components bundle + docs and the Studio bundles. The demo
# pages and Studio load the checked-in files, so the visual gate needs them
# fresh. web-components drift is not a failure: CI commits the built output on
# the PR. No CI job rebuilds the Studio bundles, so a candidate that touches a
# Studio build input or output fails when the rebuild changes an output.
# A failing build still fails the gate.
set -euo pipefail
cd "$(dirname "$0")/../.."

(cd web-components && npm run build:bundle && npm run build:docs)

# Inputs and outputs of studio/build.mjs.
studio_inputs=(
    studio/src/swc.js studio/src/rte/prosemirror.js studio/src/spectrum.css.js studio/src/markdown.js
    io/studio/src/common/fragment-version.cjs ost/src
)
studio_outputs=(
    studio/libs/swc.js studio/libs/prosemirror.js studio/libs/spectrum.js studio/libs/markdown.js
    studio/libs/fragment-version.js studio/ost/ost-new.js
)
studio_build=("${studio_inputs[@]}" "${studio_outputs[@]}")

# Same base as run-affected-tests.mjs: main's merge base, else the parent commit Pinata adds.
if git rev-parse -q --verify origin/main >/dev/null; then
    base=$(git merge-base HEAD origin/main)
elif git rev-parse -q --verify HEAD~1 >/dev/null; then
    base=HEAD~1
else
    base=HEAD
fi
touched=$(git diff --name-only "$base" -- "${studio_build[@]}"; git ls-files --others --exclude-standard -- "${studio_build[@]}")

before=$(git hash-object "${studio_outputs[@]}")
npm run build -w studio
after=$(git hash-object "${studio_outputs[@]}")

# shortcut: base drift (outputs main never rebuilt after a dependency bump) only fails a candidate that touches the Studio build; a base-vs-candidate rebuild comparison would separate the two.
if [ -n "$touched" ] && [ "$before" != "$after" ]; then
    echo "FAIL: Studio build outputs are stale. Run 'npm run build -w studio' and commit:" >&2
    paste <(echo "$before") <(echo "$after") <(printf '%s\n' "${studio_outputs[@]}") | awk '$1 != $2 { print "  " $3 }' >&2
    exit 1
fi
echo "OK: build artifacts rebuilt"
