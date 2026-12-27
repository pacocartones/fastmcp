export NO_COLOR=1
G=$(git rev-parse origin/pc/c215-zp1-green2)
git checkout -q "$G" -- src
run() { npx vitest run src/FastMCP.output-schema.test.ts src/edge/edge.output-schema.test.ts src/openapi/schemas.test.ts src/openapi/fromOpenAPI.offline.test.ts -t "and still validates with it|but not its data|escapes that clients reject|patternProperties key" > /tmp/o.txt 2>&1; echo "exit $?; $(grep -E '^ +Tests ' /tmp/o.txt | tr -s ' ') $(grep -E '^ *FAIL ' /tmp/o.txt | sed 's/.* > //' | sort -u | cut -c1-90 | tr '\n' ';')"; }
printf 'green\t%s\n' "$(run)"
for m in data map array merge edge keys; do
  git checkout -q origin/pc/c215-zp1-mut-$m -- src/unicodePatterns.ts src/edge/index.ts
  printf 'mutant %s\t%s\n' "$m" "$(run)"
  git checkout -q "$G" -- src/unicodePatterns.ts src/edge/index.ts
done
git checkout -q HEAD -- . 
