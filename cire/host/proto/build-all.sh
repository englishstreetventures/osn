set -e
root=$(git rev-parse --show-toplevel)
git -C "$root" diff "$(git merge-base HEAD origin/main)" -- cire/host/src cire/ui/src > proto/next.patch
[ -s proto/next.patch ]
bash proto/build.sh next | tail -1
git -C "$root" apply -R "$PWD/proto/next.patch"
trap 'git -C "$root" apply "$PWD/proto/next.patch"' EXIT
bash proto/build.sh today | tail -1
rm -rf proto/site-out && mkdir -p proto/site-out && cp proto/page/index.html proto/site-out/ && cp -R proto/today-out proto/site-out/today && cp -R proto/next-out proto/site-out/next
