set +e
PORT=3101 npx tsx src/examples/session-id-counter.ts > /tmp/sic.out 2>&1 & A=$!
PORT=3102 npx tsx src/examples/session-context.ts --http-stream > /tmp/sc.out 2>&1 & B=$!
FASTMCP_PORT=3103 npx tsx src/examples/custom-routes.ts > /tmp/cr.out 2>&1 & C=$!
npx tsx src/examples/https-server.ts > /tmp/hs.out 2>&1 & D=$!
for i in $(seq 40); do curl -sf localhost:3101/health >/dev/null && curl -sf localhost:3102/health >/dev/null && curl -sf localhost:3103/health >/dev/null && curl -skf https://localhost:8443/health > /dev/null && break; sleep 0.5; done
# Take the commands as each example prints them, one file for each, and fill in the session id as the text asks.
printed() { awk -v p="$2" '/^(curl|npx @model)/{n++;on=1} on{print > (p "." n)} on && !/\\$/{on=0}' "$1"; }
printed /tmp/sic.out /tmp/sic; printed /tmp/sc.out /tmp/sc; printed /tmp/cr.out /tmp/cr
for e in sic sc; do
  timeout 10 bash /tmp/$e.1 > /tmp/$e.r 2>/dev/null
  SID=$(tr -d '\r' < /tmp/$e.r | awk 'tolower($1)=="mcp-session-id:"{print $2; exit}')
  printf '%s first command\t%s\n' $e "$(tr -d '\r\n' < /tmp/$e.r | grep -oE 'HTTP/1.1 [0-9]+|"message":"[^"]*"|"serverInfo":.*' | tr '\n' ' ')"
  [ -f /tmp/$e.2 ] && { sed -i "s/YOUR_SESSION_ID/$SID/" /tmp/$e.2; printf '%s second command\t%s\n' $e "$(timeout 10 bash /tmp/$e.2 2>/dev/null | tr -d '\r\n' | cut -c1-330)"; }
done
for f in /tmp/cr.[0-9]*; do printf 'custom-routes: %s\t%s\n' "$(head -1 $f | sed 's/Authorization[^"]*/Authorization/' | cut -c1-70)" "$(timeout 40 bash $f 2>&1 | grep -v -E '^ *$|% Total|Dload|--:--|^ +[0-9]|^100' | tr -d '\r\n' | cut -c1-140)"; done
sed -n '/curl -k -X/,/}.$/p' src/examples/https-server.ts | sed 's/^ \* \{0,1\}//' > /tmp/hs.1
printf 'https-server header\t%s\n' "$(timeout 10 bash /tmp/hs.1 2>/dev/null | tr -d '\r\n' | cut -c1-200)"
kill $A $B $C $D; wait $A $B $C $D 2>/dev/null
printf 'custom-routes, fastmcp dev --tool\t'; timeout 20 npx tsx src/bin/fastmcp.ts dev src/examples/custom-routes.ts --tool list_users > /tmp/d.out 2>&1; echo "exit $? (124 is the 20 s limit), $(wc -c < /tmp/d.out) bytes"
printf 'addition, fastmcp dev --tool\t'; timeout 20 npx tsx src/bin/fastmcp.ts dev src/examples/addition.ts --tool add --args '{"a":1,"b":2}' > /tmp/d.out 2>&1; echo "exit $?"
printf 'custom-routes, inspector over stdio\t'; timeout 25 npx @modelcontextprotocol/inspector --cli npx tsx src/examples/custom-routes.ts --method tools/list > /tmp/d.out 2>&1; echo "exit $?, $(tail -c 150 /tmp/d.out | tr '\n' ' ')"
printf 'addition, inspector over stdio\t'; timeout 25 npx @modelcontextprotocol/inspector --cli npx tsx src/examples/addition.ts --method tools/list > /tmp/d.out 2>&1; echo "exit $?"
pnpm build > /tmp/b.out 2>&1; printf 'dist/examples\t%s\n' "$(ls dist/examples 2>&1 | tr '\n' ' ')"
(timeout 8 node dist/examples/custom-routes.js --transport=http-stream --port=8080 > /tmp/n.out 2>&1 &) ; sleep 4; printf 'node dist/examples/custom-routes.js\t%s\n' "$(curl -s -o /dev/null -w '%{http_code}' localhost:8080/status)"
pnpm lint > /tmp/l.out 2>&1; printf 'pnpm lint\texit %s\n' $?; grep -E "error|warn" /tmp/l.out | head -5
