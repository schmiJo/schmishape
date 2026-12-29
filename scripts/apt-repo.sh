#!/bin/bash
# Puts the packages for apt together: schmishape's, made before by electron-builder, coreshape's from its program, and the
# signed lists apt reads. All files go flat in one folder, as that of a GitHub release.
# Usage: apt-repo.sh <schmishape.deb> <coreshape-mcp program> <kernel sources> <coreshape version> <signing key> <empty folder>
set -euo pipefail
app=$1 program=$2 kernel=$3 version=$4 key=$5 out=$6
who='schmiJo <56150362+schmiJo@users.noreply.github.com>'
mkdir -p "$out"; [ -z "$(ls -A "$out")" ] || { echo "$out isn't empty"; exit 1; }
pkg=$(mktemp -d); trap 'rm -rf "$pkg"' EXIT
chmod 755 "$pkg"
install -Dm755 "$program" "$pkg/usr/bin/coreshape-mcp"
for d in MCP FILE_FORMAT KNOWN_LIMITS; do install -Dm644 "$kernel/docs/$d.md" "$pkg/usr/share/doc/coreshape/$d.md"; done
{ cat <<T
Format: https://www.debian.org/doc/packaging-manuals/copyright-format/1.0/
Upstream-Name: CoreShape
Source: https://github.com/schmiJo/OpenPartCore

Files: *
Copyright: 2026 schmiJo
License: MIT or Apache-2.0
 The Apache License 2.0 is in /usr/share/common-licenses/Apache-2.0. The MIT license:
 .
 Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation
 files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy,
 modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
 Software is furnished to do so, subject to the following conditions:
 .
 The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
 .
 THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
 WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
 COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
 OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

Files: the font in the program
Copyright: The Noto Project Authors
License: OFL-1.1
 See /usr/share/doc/coreshape/OFL.txt.
T
} > "$pkg/usr/share/doc/coreshape/copyright"
install -m644 "$kernel/crates/sketch/fonts/OFL.txt" "$pkg/usr/share/doc/coreshape/OFL.txt"
find "$pkg" -type d -exec chmod 755 {} +; chmod 644 "$pkg/usr/share/doc/coreshape/copyright"
mkdir -m755 "$pkg/DEBIAN"
cat > "$pkg/DEBIAN/control" <<T
Package: coreshape
Version: $version
Architecture: amd64
Maintainer: $who
Installed-Size: $(du -sk "$pkg/usr" | cut -f1)
Depends: libc6 (>= 2.35), libgcc-s1
Section: science
Priority: optional
Homepage: https://github.com/schmiJo/OpenPartCore
Description: CAD kernel as a tool server for AI agents
 CoreShape models exact solids: sketches with constraints, extrudes, fillets,
 lofts, assemblies and drawings, and reads and writes STEP and STL.
 This is its MCP server, coreshape-mcp, for Claude Code and other agents.
T
dpkg-deb --root-owner-group -Zxz --build "$pkg" "$out/coreshape_${version}_amd64.deb" > /dev/null
cp "$app" "$out/"
cd "$out"
dpkg-scanpackages --multiversion . /dev/null 2> /dev/null | sed 's|^Filename: \./|Filename: |' > Packages
gzip -9nk Packages
apt-ftparchive -o APT::FTPArchive::Release::Origin=schmiJo -o APT::FTPArchive::Release::Label=schmishape -o APT::FTPArchive::Release::Suite=stable release . > "$pkg/Release"
mv "$pkg/Release" Release
gpg --batch --yes --local-user "$key" --armor --detach-sign --output Release.gpg Release
gpg --batch --yes --local-user "$key" --clearsign --output InRelease Release
gpg --export "$key" > schmishape.gpg
ls -l
