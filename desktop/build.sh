#!/bin/sh
# Builds CCGSuite.exe with the current site inside it. Run from anywhere; needs Go.
set -e
cd "$(dirname "$0")"
rm -rf site && mkdir site
for item in index.html .nojekyll css js fonts vendor data art; do cp -R "../$item" site/; done
[ -f ../project.json ] && cp ../project.json site/
[ -f ../project.enc.json ] && cp ../project.enc.json site/
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o CCGSuite.exe .
rm -rf site
echo "Built desktop/CCGSuite.exe"
