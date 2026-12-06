// Unit tests for logic.js. Run: node test_logic.js  (no installs needed)
const TD = require('./logic.js');
let pass = 0, fail = 0;
function ok(cond, name, extra) { if (cond) { pass++; console.log('ok   ' + name); } else { fail++; console.log('FAIL ' + name + (extra !== undefined ? ' ' + JSON.stringify(extra) : '')); } }
const S = { business_name: 'Demo Plumbing', timezone: 'America/Phoenix' };
const NOW = Date.parse('2026-12-01T20:30:00Z'); // Tue 1:30 PM in Phoenix

// explain
ok(TD.explain(30006).kind === 'landline' && TD.explain('30006').call_back, 'explain: 30006 is a landline, call back');
ok(TD.explain(30034).every_text === true && TD.explain(30034).kind === 'registration', 'explain: 30034 is A2P registration and hits every text');
ok(TD.explain(99999).kind === 'unknown' && /99999/.test(TD.explain(99999).why), 'explain: unknown code still explains');
ok(TD.explain(null).kind === 'unknown' && TD.explain('').code === null, 'explain: no code is unknown, not a crash');
ok(TD.explain(null, 'unconfirmed').kind === 'unconfirmed', 'explain: unconfirmed is a warning');

// callback path
const cb = (status, extra) => Object.assign({ MessageSid: 'SM1', MessageStatus: status, To: '+15550100122', From: '+15550100100' }, extra || {});
let st = {};
for (const s of ['accepted', 'queued', 'sending', 'sent']) {
  const r = TD.onCallback(cb(s), st, S, NOW); ok(r.action === 'ignored', 'callback: "' + s + '" is not final, ignored'); st = r.state;
}
let r = TD.onCallback(cb('delivered'), {}, S, NOW);
ok(r.action === 'delivered' && !r.alert, 'callback: delivered, no alert');
r = TD.onCallback(cb('read'), {}, S, NOW);
ok(r.action === 'delivered', 'callback: read counts as delivered');
r = TD.onCallback(cb('undelivered', { ErrorCode: '30006' }), {}, S, NOW);
ok(r.action === 'alert' && r.alert.kind === 'landline' && /landline/.test(r.alert.text), 'callback: undelivered 30006 alerts as landline', r.alert);
ok(/\(555\) 010-0122/.test(r.alert.text) && /Tue 1:30 PM/.test(r.alert.text), 'callback: alert shows readable number and business local time', r.alert.text);
ok(r.alert.text.startsWith('[Demo Plumbing]'), 'callback: alert names the business');
const r2 = TD.onCallback(cb('undelivered', { ErrorCode: '30006' }), r.state, S, NOW + 1000);
ok(r2.action === 'duplicate', 'callback: same failure posted twice alerts once');
const r3 = TD.onCallback(cb('sent'), r.state, S, NOW + 2000);
ok(r3.action === 'ignored', 'callback: "sent" arriving after "undelivered" (out of order) changes nothing');
r = TD.onCallback(cb('failed', { ErrorCode: '30034' }), {}, S, NOW);
ok(r.action === 'alert' && /blocks every text/.test(r.alert.text), 'callback: 30034 alert says it blocks every text', r.alert.text);
r = TD.onCallback(cb('undelivered'), {}, S, NOW);
ok(r.action === 'alert' && r.alert.kind === 'unknown', 'callback: undelivered with no code still alerts');
r = TD.onCallback({ SmsSid: 'SM9', SmsStatus: 'undelivered', ErrorCode: '30003', To: '+15550100188' }, {}, S, NOW);
ok(r.action === 'alert' && r.alert.sid === 'SM9', 'callback: older SmsSid/SmsStatus field names work');
r = TD.onCallback({ foo: 'bar' }, {}, S, NOW);
ok(r.action === 'ignored', 'callback: junk body is ignored, no crash');
r = TD.onCallback(null, null, null, NOW);
ok(r.action === 'ignored', 'callback: null body and state, no crash');
r = TD.onCallback(cb('undelivered', { From: '+15550100999' }), {}, { ...S, only_from: '+15550100100' }, NOW);
ok(r.action === 'ignored' && r.reason === 'different sender', 'callback: only_from skips other senders');
r = TD.onCallback(cb('undelivered', { ErrorCode: '30006' }), {}, { ...S, realtime_callbacks: false }, NOW);
ok(r.action === 'ignored' && !r.alert, 'callback: realtime_callbacks false means the sweep alerts, not the callback');
r = TD.onCallback(cb('UNDELIVERED', { ErrorCode: '30006' }), {}, S, NOW);
ok(r.action === 'alert', 'callback: status case does not matter');

// prune keeps static data small
const pr = TD.prune({ old: NOW - 49 * 3600000, fresh: NOW - 3600000 }, NOW, 48);
ok(!pr.old && pr.fresh, 'prune: drops keys older than 48 hours');

// property test: any order of callbacks for one message -> exactly one alert if a bad final state is in there, else none
let propOk = true, propRuns = 0;
const pool = ['queued', 'sending', 'sent', 'undelivered', 'failed', 'delivered', 'sent', 'queued'];
for (let i = 0; i < 3000; i++) {
  const n = 1 + Math.floor(Math.random() * 6);
  const seq = Array.from({ length: n }, () => pool[Math.floor(Math.random() * pool.length)]);
  let s2 = {}, alerts = 0;
  for (const x of seq) { const rr = TD.onCallback(cb(x, { ErrorCode: '30007' }), s2, S, NOW); s2 = rr.state; if (rr.alert) alerts++; }
  const shouldAlert = seq.some(x => x === 'undelivered' || x === 'failed') ? 1 : 0;
  if (alerts !== shouldAlert) { propOk = false; console.log('  bad sequence', seq, alerts); break; }
  propRuns++;
}
ok(propOk, 'callback: 3,000 random orders and repeats, never more than one alert per message (' + propRuns + ' runs)');

// sweep path on the demo log
const log = TD.demoLog(NOW);
let sw = TD.sweep(log, {}, S, NOW);
const kinds = sw.alerts.map(a => a.kind + (a.code ? ':' + a.code : '')).sort();
ok(JSON.stringify(kinds) === JSON.stringify(['filtered:30007', 'landline:30006', 'registration:30034', 'registration:30034', 'unconfirmed', 'unreachable:30003']), 'sweep: finds 5 failures and 1 unconfirmed text', kinds);
ok(sw.counts.delivered === 1 && sw.counts.skipped === 2, 'sweep: skips inbound and messages older than the lookback', sw.counts);
ok(!sw.alerts.some(a => a.to === '+15550100177'), 'sweep: a text sent 3 minutes ago is not called unconfirmed yet');
ok(/2 texts failed for the same reason/.test(sw.headline || ''), 'sweep: 2 A2P failures give one headline', sw.headline);
let sw2 = TD.sweep(log, sw.state, S, NOW + 5 * 60000);
ok(sw2.alerts.length === 0 && sw2.counts.already_alerted === 6, 'sweep: the next run does not alert again', sw2.counts);
// callbacks on: recent failures wait for the callback, older ones are caught as a backup
const S2 = { ...S, realtime_callbacks: true, callback_grace_minutes: 20 };
sw = TD.sweep(log, {}, S2, NOW);
ok(sw.counts.waiting_for_callback === 1 && !sw.alerts.some(a => a.to === '+15550100188'), 'sweep: with callbacks on, a failure from 15 min ago is left to the callback', sw.counts);
ok(sw.alerts.some(a => a.to === '+15550100122'), 'sweep: with callbacks on, an older failure is still caught as a backup');
// a failure the callback already alerted is not alerted again by the sweep
const cbState = TD.onCallback({ MessageSid: log[1].sid, MessageStatus: 'undelivered', ErrorCode: '30006', To: log[1].to }, {}, S, NOW - 40 * 60000).state;
sw = TD.sweep(log, cbState, S, NOW);
ok(!sw.alerts.some(a => a.sid === log[1].sid), 'sweep: skips a failure the callback path already alerted');
sw = TD.sweep(log, {}, { ...S, alert_unconfirmed: false }, NOW);
ok(!sw.alerts.some(a => a.kind === 'unconfirmed'), 'sweep: alert_unconfirmed false turns off the warnings');
sw = TD.sweep(log, {}, { ...S, only_from: '+15550100999' }, NOW);
ok(sw.alerts.length === 0, 'sweep: only_from filters by sender');
sw = TD.sweep([{ sid: 'SMx', direction: 'outbound-api', status: 'undelivered', date_created: 'not a date' }], {}, S, NOW);
ok(sw.alerts.length === 0 && sw.counts.skipped === 1, 'sweep: bad dates are skipped, no crash');
sw = TD.sweep(null, null, null, NOW);
ok(sw.alerts.length === 0, 'sweep: empty input, no crash');
ok(TD.parseTime('Tue, 01 Dec 2026 20:00:00 +0000') === Date.parse('2026-12-01T20:00:00Z'), 'sweep: reads Twilio RFC 2822 dates');

// sweep query
const q = TD.sweepQuery({ lookback_minutes: 60, only_from: '+15550100100' }, NOW);
ok(q['DateSent>'] === '2026-12-01T19:30:00Z' && q.PageSize === 1000 && q.From === '+15550100100', 'sweepQuery: DateSent> in GMT, page size, sender filter', q);

// precheck
ok(TD.precheck({ valid: true, line_type_intelligence: { type: 'landline' } }).can_text === false, 'precheck: landline cannot be texted');
ok(TD.precheck({ valid: true, line_type_intelligence: { type: 'mobile' } }).verdict === 'yes', 'precheck: mobile is fine');
ok(TD.precheck({ valid: true, line_type_intelligence: { type: 'fixedVoip' } }).verdict === 'maybe', 'precheck: fixed VoIP is a maybe');
ok(TD.precheck({ valid: false }).can_text === false, 'precheck: invalid number');
ok(TD.precheck({}).verdict === 'maybe', 'precheck: no line type data is a maybe, not a crash');
ok(TD.precheck(TD.demoLookup('+15550100122')).line_type === 'landline', 'precheck: demo lookup marks numbers ending in 2 as landlines');

// local time uses the business timezone, not the server
ok(TD.localTime(NOW, 'America/New_York') === 'Tue 3:30 PM' && TD.localTime(NOW, 'America/Phoenix') === 'Tue 1:30 PM', 'localTime: business timezone, not server');
ok(TD.localTime(NOW, 'Not/AZone').length > 0, 'localTime: bad timezone falls back, no crash');

// house style: no em dash in any text the owner sees
const all = JSON.stringify(TD.CODES) + JSON.stringify(TD.sweep(TD.demoLog(NOW), {}, S, NOW));
ok(!/\u2014/.test(all) && !/\u2014/.test(require('fs').readFileSync(__filename.replace('test_logic.js', 'logic.js'), 'utf8')), 'no em dash in logic.js or alert text');

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
