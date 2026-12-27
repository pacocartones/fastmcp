export NO_COLOR=1
G=$(git rev-parse origin/pc/c215-nf1-green3)
git checkout -q "$G" -- src
run() { npx vitest run src/FastMCP.routes.test.ts -t "does not hide the built-in endpoints|still answers it|is sent, not the built-in|read part of" > /tmp/o.txt 2>&1; echo "exit $?; $(grep -E '^ +Tests ' /tmp/o.txt | tr -s ' ') $(grep -E '^ *FAIL ' /tmp/o.txt | sed 's/.* > //' | sort -u | cut -c1-90 | tr '\n' ';')"; }
printf 'green\t%s\n' "$(run)"
for m in status headers gone didread ended routed release; do
  git checkout -q origin/pc/c215-nf1-mut3-$m -- src/FastMCP.ts
  printf 'mutant %s\t%s\n' "$m" "$(run)"
  git checkout -q "$G" -- src/FastMCP.ts
done
git checkout -q HEAD -- . 
