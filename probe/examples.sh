set +e
PORT=3101 npx tsx src/examples/session-id-counter.ts > /tmp/sic.out 2>&1 & A=$!
PORT=3102 npx tsx src/examples/session-context.ts --http-stream > /tmp/sc.out 2>&1 & B=$!
FASTMCP_PORT=3103 npx tsx src/examples/custom-routes.ts > /tmp/cr.out 2>&1 & C=$!
for i in $(seq 40); do curl -sf localhost:3101/health >/dev/null && curl -sf localhost:3102/health >/dev/null && curl -sf localhost:3103/health >/dev/null && break; sleep 0.5; done
# The commands exactly as each example prints them.
sed -n '/^curl/,/mcp$/p' /tmp/sic.out > /tmp/sic.sh
sed -n '/^curl/,/mcp$/p' /tmp/sc.out > /tmp/sc.sh
sed -n '/^curl/,/^$/p' /tmp/cr.out | sed '/^MCP Tools/,$d' > /tmp/cr.sh
echo "### session-id-counter, as printed"; cat /tmp/sic.sh; echo "-- run"; timeout 15 bash /tmp/sic.sh; echo
echo "### session-context, as printed"; cat /tmp/sc.sh; echo "-- run"; timeout 15 bash /tmp/sc.sh; echo
echo "### session-id-counter, the same commands with an Accept header"
sed 's/^curl /curl -si -H "Accept: application\/json, text\/event-stream" /' /tmp/sic.sh > /tmp/sic2.sh
timeout 15 bash /tmp/sic2.sh > /tmp/sic2.out; cat /tmp/sic2.out; echo
SID=$(tr -d '\r' < /tmp/sic2.out | awk 'tolower($1)=="mcp-session-id:"{print $2; exit}')
echo "-- and with the session id filled in"
sed "s/YOUR_SESSION_ID/$SID/" /tmp/sic2.sh | sed -n '/^curl.*/,/mcp$/p' | tail -5 > /tmp/sic3.sh; timeout 15 bash /tmp/sic3.sh; echo
echo "### custom-routes, as printed"; cat /tmp/cr.sh; echo "-- run"; timeout 15 bash /tmp/cr.sh | cut -c1-160 | grep -v '^ *$' | tail -40
kill $A $B $C
echo "### stdio examples: stdout lines that are not JSON"
I='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}'
for e in session-context custom-logger addition; do
  (echo "$I"; sleep 3) | timeout 10 npx tsx src/examples/$e.ts 2>/dev/null > /tmp/o
  echo "$e: $(grep -vc '^{' /tmp/o) lines not JSON, $(grep -c '^{' /tmp/o) JSON"; grep -v '^{' /tmp/o | head -4
done
echo "### dev on the examples, as their headers say"
echo "-- session-context"; timeout 20 npx tsx src/bin/fastmcp.ts dev src/examples/session-context.ts --tool whoami 2>&1 | head -30; echo "exit ${PIPESTATUS[0]}"
echo "-- custom-routes"; timeout 20 npx tsx src/bin/fastmcp.ts dev src/examples/custom-routes.ts --tool list_users 2>&1 | head -30; echo "exit ${PIPESTATUS[0]}"
