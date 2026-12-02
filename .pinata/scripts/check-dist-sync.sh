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

# studio/build.mjs: each input and the output it builds, in pairs.
studio_pairs=(
    studio/src/swc.js studio/libs/swc.js
    studio/src/rte/prosemirror.js studio/libs/prosemirror.js
    studio/src/spectrum.css.js studio/libs/spectrum.js
    studio/src/spectrum.css.js studio/libs/spectrum.css
    studio/src/markdown.js studio/libs/markdown.js
    io/studio/src/common/fragment-version.cjs studio/libs/fragment-version.js
    ost/src studio/ost/ost-new.js
)

# Same base as run-affected-tests.mjs: main's merge base, else the parent commit Pinata adds.
if git rev-parse -q --verify origin/main >/dev/null; then
    base=$(git merge-base HEAD origin/main)
elif git rev-parse -q --verify HEAD~1 >/dev/null; then
    base=HEAD~1
else
    base=HEAD
fi
changed() { [ -n "$(git diff --name-only "$base" -- "$@"; git ls-files --others --exclude-standard -- "$@")" ]; }
hash_of() { if [ -e "$1" ]; then git hash-object "$1"; else echo missing; fi; }

# Read before the build, which rewrites the outputs.
before=() touched=()
for ((i = 0; i < ${#studio_pairs[@]}; i += 2)); do
    before[i]=$(hash_of "${studio_pairs[i + 1]}")
    touched[i]=$(changed "${studio_pairs[i]}" "${studio_pairs[i + 1]}" && echo 1 || true)
done
npm run build -w studio

# An output is checked only when the candidate touched its input or the output
# itself. Outputs main left stale are restored, so they stay out of the diff.
stale=()
for ((i = 0; i < ${#studio_pairs[@]}; i += 2)); do
    output=${studio_pairs[i + 1]}
    if [ -n "${touched[i]}" ]; then
        [ "${before[i]}" != "$(hash_of "$output")" ] && stale+=("$output")
    elif git ls-files --error-unmatch "$output" >/dev/null 2>&1; then
        git checkout -q -- "$output"
    else
        rm -f "$output"
    fi
done

if [ ${#stale[@]} -gt 0 ]; then
    echo "FAIL: Studio build outputs are stale. Run 'npm run build -w studio' and commit:" >&2
    printf '  %s\n' "${stale[@]}" >&2
    exit 1
fi
echo "OK: build artifacts rebuilt"
