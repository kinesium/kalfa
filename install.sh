#!/bin/sh
# Installs kalfa, or brings it to the newest release:
#
#   curl -fsSL https://github.com/kinesium/kalfa/releases/latest/download/install.sh | sh
#
# It puts the release into ~/.local/share/kalfa/app and a link to it into
# ~/.local/bin, and changes no settings of any harness: `kalfa setup install`
# does that. KALFA_VERSION names a version in the place of the newest one, and
# KALFA_PACKAGE a file of a release that is here already.
set -eu

repository=https://github.com/kinesium/kalfa
app=${XDG_DATA_HOME:-$HOME/.local/share}/kalfa/app
bin=${KALFA_BIN_DIR:-$HOME/.local/bin}

fail() {
	echo "kalfa: $1" >&2
	exit 1
}

# kalfa runs on the Node that is here; a harness that installs it brings its own in KALFA_NODE.
node=${KALFA_NODE:-node}
command -v "$node" > /dev/null || fail "it needs Node 22.13 or newer, and there is no node on PATH (https://nodejs.org)"
"$node" -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 13) ? 0 : 1)' || fail "it needs Node 22.13 or newer, and $node is $("$node" --version)"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

if [ -n "${KALFA_PACKAGE:-}" ]; then
	package=$KALFA_PACKAGE
else
	version=${KALFA_VERSION:-}
	if [ -z "$version" ]; then
		newest=$(curl -fsSL -o /dev/null -w '%{url_effective}' "$repository/releases/latest") || fail "GitHub does not answer; try again"
		version=${newest##*/v}
		case $version in
		[0-9]*) ;;
		*) fail "there is no release of kalfa yet" ;;
		esac
	fi
	file=kalfa-$version.tar.gz
	package=$work/$file
	curl -fsSL -o "$package" "$repository/releases/download/v$version/$file" || fail "the release $version has no $file"
	# GitHub signs which workflow built the file. gh can check it, and needs an account for that.
	if command -v gh > /dev/null && gh auth status > /dev/null 2>&1; then
		gh attestation verify "$package" --repo kinesium/kalfa > /dev/null || fail "$file is not the one that kalfa's release workflow built"
		echo "kalfa $version: built by kalfa's release workflow, as GitHub signed it"
	fi
fi

mkdir "$work/package"
tar -xzf "$package" -C "$work/package"
version=$("$node" -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).version' "$work/package/package.json")
mkdir -p "$app" "$bin"
rm -rf "$app/$version.new"
mv "$work/package" "$app/$version.new"
rm -rf "$app/$version"
mv "$app/$version.new" "$app/$version"
before=$(readlink "$app/current" || true)
ln -s "$version" "$app/current.$$"
mv -f "$app/current.$$" "$app/current" 2> /dev/null || true
# `mv` onto a link to a folder moves into that folder, so the link is made again where it has to be.
if [ "$(readlink "$app/current")" != "$version" ]; then
	rm -f "$app/current/current.$$" "$app/current.$$"
	ln -sfn "$version" "$app/current"
fi

for name in kalfa kalfa-hook; do
	target=$bin/$name
	if [ -e "$target" ] && [ ! -h "$target" ]; then
		echo "kalfa: $target is there and is not kalfa's, so it stays as it is" >&2
	else
		ln -sfn "$app/current/dist/$name" "$target"
	fi
done

# The version before stays, for the sessions that run on it; older ones go.
for dir in "$app"/*; do
	case ${dir##*/} in
	current | "$version" | "$before") ;;
	*) rm -rf "$dir" ;;
	esac
done

echo "kalfa $version is in $app/current"
if [ -f "${XDG_CONFIG_HOME:-$HOME/.config}/kalfa/install.yaml" ]; then
	"$bin/kalfa" setup install
else
	echo "What it can do, and what is on: kalfa setup modules"
	echo "Put it into your harnesses:     kalfa setup install"
fi
case :$PATH: in
*:"$bin":*) ;;
*) echo "$bin is not on PATH; add this line to your shell's profile: export PATH=\"$bin:\$PATH\"" ;;
esac
