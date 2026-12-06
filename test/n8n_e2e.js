// End to end test against a running local n8n.
// Default: the test copy (python3 test/make_test_copy.py) with test/fake-twilio.js running on :7788.
// DEMO=1: the untouched workflow.json in demo mode (no fake server needed).
// Run: N8N=http://localhost:5692 node test/n8n_e2e.js
const N8N = process.env.N8N || 'http://localhost:5678';
const FAKE = process.env.FAKE || 'http://localhost:7788';
const DEMO = process.env.DEMO === '1';
const RUN = Date.now().toString(36); // fresh message ids each run, because the workflow remembers what it alerted
let pass = 0, fail = 0;
function ok(cond, name, extra) { if (cond) { pass++; console.log('ok   ' + name); } else { fail++; console.log('FAIL ' + name + (extra !== undefined ? ' ' + JSON.stringify(extra).slice(0, 600) : '')); } }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const form = o => new URLSearchParams(o).toString();
async function status(fields) {
  const t = Date.now();
  const r = await fetch(N8N + '/webhook/text-status', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form(fields) });
  return { code: r.status, body: await r.text(), ms: Date.now() - t };
}
async function sweep() { const r = await fetch(N8N + '/webhook/text-sweep'); return { code: r.status, json: await r.json() }; }
async function pre(to) { const r = await fetch(N8N + '/webhook/text-precheck', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ to }) }); return { code: r.status, json: await r.json() }; }
async function fake(path, body) { const r = await fetch(FAKE + path, body ? { method: 'POST', body: JSON.stringify(body) } : {}); return r.json(); }
async function alertsSince(n, wait = 2500) { await sleep(wait); const s = await fake('/_state'); return s.alerts.slice(n); }
const FROM = '+15550100100';
const cb = (sid, st, extra) => Object.assign({ MessageSid: sid, SmsSid: sid, MessageStatus: st, SmsStatus: st, To: '+15550100122', From: FROM, AccountSid: 'ACtest0000000000000000000000000000', ApiVersion: '2010-04-01' }, extra || {});
const rfc = min => new Date(Date.now() - min * 60000).toUTCString().replace('GMT', '+0000');
const msg = (sid, to, st, code, min, extra) => Object.assign({ sid, direction: 'outbound-api', from: FROM, to, status: st, error_code: code, date_created: rfc(min), date_sent: rfc(min), date_updated: rfc(min) }, extra || {});

(async () => {
  if (DEMO) {
    console.log('== untouched workflow.json, demo mode');
    const s = await sweep();
    const c = s.json.counts || {};
    ok(s.code === 200 && s.json.demo_mode === true, 'sweep answers 200 in demo mode', s.json);
    ok(c.failed === 5 && c.delivered === 1 && c.skipped === 2, 'demo log: 5 failed, 1 delivered, inbound and old skipped', c);
    ok((s.json.alerts.length + c.already_alerted) === 6, 'demo log: 6 alerts (5 failed + 1 unconfirmed), counting any the 5 minute timer already sent', c);
    const p = await pre('+15550100122');
    ok(p.code === 200 && p.json.can_text === false && p.json.line_type === 'landline', 'demo lookup: landline, call back instead', p.json);
    const m = await pre('+15550100111');
    ok(m.json.verdict === 'yes', 'demo lookup: mobile, text away', m.json);
    const r = await status(cb('SMdemo' + RUN, 'undelivered', { ErrorCode: '30006' }));
    ok(r.code === 200 && r.body === '', 'status callback answers 200 with an empty body', r);
    console.log('\n' + pass + ' passed, ' + fail + ' failed');
    process.exit(fail ? 1 : 0);
  }

  console.log('== status callback path (real time)');
  await fake('/_reset');
  let n0 = (await fake('/_state')).alerts.length;
  for (const st of ['queued', 'sent']) {
    const r = await status(cb('SMa' + RUN, st));
    ok(r.code === 200 && r.body === '', `"${st}" callback answers 200, empty body (${r.ms} ms)`, r);
  }
  let r = await status(cb('SMok' + RUN, 'delivered'));
  ok(r.code === 200, 'delivered callback answers 200');
  let got = await alertsSince(n0);
  ok(got.length === 0, 'queued, sent, delivered: no alert', got);
  r = await status(cb('SMa' + RUN, 'undelivered', { ErrorCode: '30006' }));
  ok(r.code === 200 && r.ms < 2000, `undelivered 30006 answers 200 fast (${r.ms} ms)`, r);
  got = await alertsSince(n0);
  ok(got.length === 1 && got[0].alert.kind === 'landline' && /Call them back/.test(got[0].text) && got[0].content === got[0].text, 'one alert posted: landline, call them back (text and content keys)', got);
  n0 += got.length;
  await status(cb('SMa' + RUN, 'undelivered', { ErrorCode: '30006' }));
  await status(cb('SMa' + RUN, 'sent'));
  got = await alertsSince(n0);
  ok(got.length === 0, 'same failure again, then a late "sent": no second alert', got);
  await status(cb('SMb' + RUN, 'failed', { ErrorCode: '30034', To: '+15550100133' }));
  got = await alertsSince(n0);
  ok(got.length === 1 && /blocks every text/.test(got[0].text), '30034 alert says it blocks every text', got);
  n0 += got.length;
  await status(cb('SMc' + RUN, 'undelivered', { ErrorCode: '30006', From: '+15550100999' }));
  got = await alertsSince(n0);
  ok(got.length === 0, 'only_from: a different sender is ignored', got);

  console.log('== sweep path (reads the Twilio log)');
  const msgs = [
    msg('SMa' + RUN, '+15550100122', 'undelivered', 30006, 30),          // already alerted by the callback
    msg('X1' + RUN, '+15550100211', 'failed', 30007, 25),
    msg('X2' + RUN, '+15550100212', 'undelivered', 30034, 40),
    msg('X3' + RUN, '+15550100213', 'failed', 30034, 35),
    msg('X4' + RUN, '+15550100214', 'sent', null, 45),                    // never confirmed
    msg('X5' + RUN, '+15550100215', 'sent', null, 2),                     // too new to worry about
    msg('X6' + RUN, '+15550100216', 'undelivered', 30003, 3),             // fresh: leave it to the callback
    msg('X7' + RUN, '+15550100217', 'delivered', null, 20),
    msg('X8' + RUN, FROM, 'received', null, 10, { direction: 'inbound', from: '+15550100218', to: FROM }),
    msg('X9' + RUN, '+15550100219', 'undelivered', 30006, 10, { from: '+15550100999' }),
  ];
  await fake('/_set', { messages: msgs });
  let s = await sweep();
  let c = s.json.counts || {};
  ok(s.code === 200 && c.waiting_for_callback === 1 && c.already_alerted === 1, 'sweep: skips the one the callback alerted, waits on the fresh failure', c);
  got = await alertsSince(n0);
  const tos = got.filter(a => a.alert).map(a => a.alert.to).sort();
  ok(JSON.stringify(tos) === JSON.stringify(['+15550100211', '+15550100212', '+15550100213', '+15550100214']), 'sweep: alerts on 30007, two 30034s, and the unconfirmed one', tos);
  ok(got.some(a => !a.alert && /2 texts failed for the same reason/.test(a.text)), 'sweep: one headline for the 2 A2P failures', got.map(a => a.text));
  ok(got.find(a => a.alert && a.alert.to === '+15550100214').alert.kind === 'unconfirmed', 'sweep: a text "sent" 45 min ago is flagged unconfirmed, not failed');
  n0 += got.length;
  const st = await fake('/_state');
  const q = st.queries[st.queries.length - 1].query;
  const since = Date.parse(q['DateSent>']);
  ok(st.auth_failures === 0, 'Twilio credential sent as Basic auth (fake API accepted it)');
  ok(Math.abs(Date.now() - 180 * 60000 - since) < 3 * 60000 && q.PageSize === '1000' && q.From === FROM, 'list query: DateSent> 3 hours back in GMT, PageSize 1000, From filter', q);
  s = await sweep();
  got = await alertsSince(n0);
  ok(got.length === 0 && s.json.counts.already_alerted === 5, 'second sweep: no repeat alerts', s.json.counts);
  // The callback for X6 never came. 15 minutes later the sweep catches it as a backup.
  msgs[6] = msg('X6' + RUN, '+15550100216', 'undelivered', 30003, 15);
  await fake('/_set', { messages: msgs });
  s = await sweep();
  got = await alertsSince(n0);
  ok(got.length === 1 && got[0].alert.to === '+15550100216' && got[0].alert.kind === 'unreachable', 'missed callback: the sweep alerts after the grace window', got);
  n0 += got.length;

  console.log('== before you text (Lookup)');
  let p = await pre('+15550100122');
  ok(p.json.can_text === false && p.json.line_type === 'landline', 'landline: do not text, call back', p.json);
  p = await pre('+15550100111');
  ok(p.json.can_text === true && p.json.verdict === 'yes', 'mobile: text away', p.json);
  p = await pre('+15550100116');
  ok(p.json.verdict === 'maybe' && p.json.line_type === 'fixedVoip', 'fixed VoIP: maybe', p.json);
  p = await pre('+1234');
  ok(p.json.can_text === false && p.json.verdict === 'no', 'invalid number: no', p.json);
  p = await pre('+15550100500');
  ok(p.code === 200 && p.json.can_text === true && p.json.lookup_error === true, 'Lookup down (HTTP 500): still answers, never blocks the text', p.json);
  const lk = (await fake('/_state')).lookups;
  ok(lk.every(l => l.query.Fields === 'line_type_intelligence'), 'Lookup asked for Fields=line_type_intelligence');

  console.log('== load');
  const many = await Promise.all(Array.from({ length: 20 }, (_, i) => status(cb('SMload' + i + RUN, 'undelivered', { ErrorCode: '30005', To: '+1555010030' + String(i).padStart(1, '0') }))));
  ok(many.every(x => x.code === 200), '20 failure callbacks at once: all 200', many.map(x => x.code));
  got = await alertsSince(n0, 5000);
  ok(got.length === 20, '20 failure callbacks at once: 20 alerts', got.length);
  n0 += got.length;
  const dup = await Promise.all(Array.from({ length: 5 }, () => status(cb('SMdup' + RUN, 'undelivered', { ErrorCode: '30006' }))));
  got = await alertsSince(n0, 4000);
  console.log('info same failure posted 5 times at the same instant -> ' + got.length + ' alert(s) (static data is not shared between parallel runs; see TESTING.md)');
  ok(dup.every(x => x.code === 200) && got.length >= 1, 'same failure 5 times at once: all 200, at least one alert');

  n0 += got.length;
  // Known limit, measured: callbacks that land in the same instant each save static data, and the last save wins.
  // The callback alerts are all sent, but the sweep may not see some of them as already alerted.
  const burst = Array.from({ length: 20 }, (_, i) => 'SMburst' + i + RUN);
  await Promise.all(burst.map(sid => status(cb(sid, 'undelivered', { ErrorCode: '30005', To: '+15550100300' }))));
  got = await alertsSince(n0, 5000); n0 += got.length;
  await fake('/_set', { messages: burst.map(sid => msg(sid, '+15550100300', 'undelivered', 30005, 15)) });
  s = await sweep();
  const again = await alertsSince(n0, 3000);
  console.log('info burst of 20 callbacks in the same instant -> ' + got.length + ' callback alerts; a sweep 15 min later re-alerted ' + again.length + ' of them (see TESTING.md, known limit)');

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
