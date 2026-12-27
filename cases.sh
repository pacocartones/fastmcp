export NO_COLOR=1
F=src/FastMCP.ts
if ! grep -q answeredRequests $F; then printf 'mutants\tnot on the base\n'; exit 0; fi
run() { timeout 200 npx vitest run src/FastMCP.routes.test.ts -t "notFound|Node response answered" > /tmp/o.txt 2>&1; echo "exit $?; $(grep -E '^ +Tests ' /tmp/o.txt | tr -s ' ') $(grep -E '^ *FAIL ' /tmp/o.txt | sed 's/.* > //' | sort -u | cut -c1-90 | tr '\n' ';')"; }
cp $F /tmp/keep.ts
printf 'no mutant\t%s\n' "$(run)"
m() { cp /tmp/keep.ts $F; perl -0pi -e "$2" $F; if cmp -s $F /tmp/keep.ts; then printf 'mutant %s\tNOT APPLIED\n' "$1"; else printf 'mutant %s\t%s\n' "$1" "$(run)"; fi; cp /tmp/keep.ts $F; }
m answered 's/!this\.#answeredRequests\.has\(req\) &&\n//'
m status 's/honoResponse\.status === this\.#notFoundStatuses\.get\(req\)/this.#notFoundStatuses.has(req)/'
m headers 's/!res\.headersSent &&\n//'
m destroyed 's/!res\.destroyed &&\n//'
m flowing 's/req\.readableFlowing === null &&\n//'
m didread 's/!req\.readableDidRead &&\n//'
m ended 's/!req\.readableDidRead &&\n\s*!req\.readableEnded;/!req.readableDidRead;/'
m returned 's/returned \?\? c\.res/returned/'
m release 's/res\.once\("close", \(\) => void cancelResponseBody\(honoResponse\)\);//'
