#!/bin/sh
# kalfa, for a shell: it runs on the Node of PATH, or where that has none on the
# one that kalfa-node finds, as in a harness that brings its own.
self=$0
while [ -h "$self" ]; do
	link=$(readlink "$self")
	case $link in
	/*) self=$link ;;
	*) self=${self%/*}/$link ;;
	esac
done
here=${self%/*}
exec "$here/kalfa-node" "$here/kalfa.mjs" "$@"
