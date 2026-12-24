set -e
out=$PWD/proto/$1-out
PROTO_OUT=$out bunx --bun vite build --config proto/vite.config.ts --logLevel error >/dev/null 2>$TMPDIR/build.err || { cat $TMPDIR/build.err; exit 1; }
[ -f $out/proto/index.html ] && sed -e 's#\.\./app#./app#g' -e 's#type="module" crossorigin#defer#' -e 's# crossorigin##g' $out/proto/index.html > $out/index.html && rm $out/proto/index.html && rmdir $out/proto
ls -la $out | awk '{print $5,$9}'; grep -o 'src="[^"]*"\|href="[^"]*app[^"]*"' $out/index.html
