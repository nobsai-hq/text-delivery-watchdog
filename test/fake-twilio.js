// A tiny fake of the 2 Twilio endpoints this workflow reads, plus an alert inbox. Test only.
// GET  /2010-04-01/Accounts/{sid}/Messages.json   (Basic auth required)
// GET  /v2/PhoneNumbers/{number}?Fields=line_type_intelligence   (Basic auth required; +15550100500 returns HTTP 500)
// POST /alert   records alert posts.   POST /_set {messages}   POST /_reset   GET /_state
const http = require('http');
const TD = require('../logic.js');
const PORT = Number(process.env.PORT || 7788);
const AUTH = 'Basic ' + Buffer.from('ACtest0000000000000000000000000000:test-token').toString('base64');
let state;
function reset() { state = { messages: TD.demoLog(Date.now()), alerts: [], queries: [], lookups: [], auth_failures: 0 }; }
reset();
function send(res, code, obj) { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); }
http.createServer((req, res) => {
  let body = '';
  req.on('data', c => (body += c));
  req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    const p = u.pathname;
    if (p === '/_reset') { reset(); return send(res, 200, { ok: true }); }
    if (p === '/_state') return send(res, 200, state);
    if (p === '/_set') { state.messages = JSON.parse(body).messages; return send(res, 200, { ok: true, n: state.messages.length }); }
    if (p === '/alert' && req.method === 'POST') { state.alerts.push(JSON.parse(body || '{}')); return send(res, 200, { ok: true }); }
    const isList = /^\/2010-04-01\/Accounts\/[^/]+\/Messages\.json$/.test(p);
    const isLookup = /^\/v2\/PhoneNumbers\/[^/]+$/.test(p);
    if (isList || isLookup) {
      if (req.headers.authorization !== AUTH) { state.auth_failures++; return send(res, 401, { code: 20003, message: 'Authenticate' }); }
      if (isList) {
        state.queries.push({ path: p, query: Object.fromEntries(u.searchParams) });
        return send(res, 200, { messages: state.messages, next_page_uri: null, page: 0, page_size: 1000 });
      }
      const num = decodeURIComponent(p.split('/').pop());
      state.lookups.push({ number: num, query: Object.fromEntries(u.searchParams) });
      if (num === '+15550100500') return send(res, 500, { message: 'fake outage' });
      return send(res, 200, TD.demoLookup(num));
    }
    send(res, 404, { message: 'not found' });
  });
}).listen(PORT, () => console.log('fake twilio on ' + PORT));
