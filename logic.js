// Text delivery watchdog rules (No BS AI). MIT license.
// Shared by the n8n Code nodes, test_logic.js, and the demo page, so all three run the same code.
// The one rule: "sent" is not "delivered". Only act on final states, and tell a person when a text did not land.
const TD = (() => {
  // Twilio message statuses. Only the final ones mean anything for "did it land?".
  const FINAL_OK = ['delivered', 'read'];
  const FINAL_BAD = ['undelivered', 'failed'];
  const IN_FLIGHT = ['accepted', 'scheduled', 'queued', 'sending', 'sent'];

  // Plain-English reasons for the Twilio error codes a missed-call text-back actually hits.
  // Twilio's docs say not to branch on error codes in code, so we only use them to explain, never to decide
  // whether to alert. Any failed or undelivered text alerts, with or without a code we know.
  // kind: what kind of problem. call_back: tell the owner to call. retry_text: is texting again worth it.
  // every_text: this problem will hit every text from this number, not just this one.
  const CODES = {
    30006: { kind: 'landline', why: 'it is a landline, or the carrier cannot take texts', todo: 'Call them back. Do not text this number again.', call_back: true, retry_text: false },
    21614: { kind: 'landline', why: 'it is not a mobile number', todo: 'Call them back. Do not text this number again.', call_back: true, retry_text: false },
    21610: { kind: 'opted_out', why: 'this person replied STOP to you before', todo: 'Do not text. Call them back, they called you.', call_back: true, retry_text: false },
    30034: { kind: 'registration', why: 'your number is not registered for US business texting (A2P 10DLC)', todo: 'Call them back now. Then finish A2P registration. Until it is approved, no US text from this number will arrive.', call_back: true, retry_text: false, every_text: true },
    30035: { kind: 'registration', why: 'your number is still being set up for US business texting (A2P 10DLC)', todo: 'Call them back now. Texts start landing once the setup finishes.', call_back: true, retry_text: false, every_text: true },
    30032: { kind: 'registration', why: 'your toll-free number is not verified for texting', todo: 'Call them back now. Then finish toll-free verification.', call_back: true, retry_text: false, every_text: true },
    30018: { kind: 'registration', why: 'the destination network needs your sender ID registered first', todo: 'Call them back now. Then register the sender ID with your provider.', call_back: true, retry_text: false, every_text: true },
    30007: { kind: 'filtered', why: 'Twilio or the carrier filtered it', todo: 'Call them back. Then check your A2P registration and the message wording against carrier rules.', call_back: true, retry_text: false },
    30004: { kind: 'filtered', why: 'the destination is blocked from getting it (blocked number, phone off, landline, or carrier filtering)', todo: 'Call them back. Do not keep texting.', call_back: true, retry_text: false },
    30450: { kind: 'filtered', why: 'Twilio fraud protection blocked it for now (usually 15 to 30 minutes)', todo: 'Call them back. A text after the block ends may work.', call_back: true, retry_text: true },
    30003: { kind: 'unreachable', why: 'their phone is off or out of coverage', todo: 'Call them back. A text later may work.', call_back: true, retry_text: true },
    30005: { kind: 'bad_number', why: 'the carrier does not know this number (it may no longer exist)', todo: 'Call them back to confirm the number.', call_back: true, retry_text: false },
    21211: { kind: 'bad_number', why: 'the "To" number is not a valid phone number', todo: 'Check the number format (E.164, like +15551234567).', call_back: true, retry_text: false },
    30008: { kind: 'carrier', why: 'the carrier gave an unknown error', todo: 'Call them back. One more text later is fine.', call_back: true, retry_text: true },
    30017: { kind: 'carrier', why: 'the carrier network was congested', todo: 'Call them back. One more text later is fine.', call_back: true, retry_text: true },
    30022: { kind: 'limit', why: 'you hit your US A2P 10DLC sending rate limit', todo: 'Call them back. Slow down sends or ask for a higher limit.', call_back: true, retry_text: true, every_text: true },
    30023: { kind: 'limit', why: 'you hit your daily US A2P 10DLC message cap', todo: 'Call them back. Texts work again after the cap resets.', call_back: true, retry_text: true, every_text: true },
    30027: { kind: 'limit', why: 'you hit the T-Mobile daily message limit', todo: 'Call them back. Texts work again after the limit resets.', call_back: true, retry_text: true, every_text: true },
    30036: { kind: 'expired', why: 'it waited in the queue longer than its validity period and was not sent', todo: 'Call them back.', call_back: true, retry_text: true },
    30001: { kind: 'account', why: 'your account sent too many at once (queue overflow)', todo: 'Call them back. Check what is sending so many texts.', call_back: true, retry_text: true, every_text: true },
    30002: { kind: 'account', why: 'your messaging account is suspended', todo: 'Call them back. Contact your provider today.', call_back: true, retry_text: false, every_text: true },
    30037: { kind: 'account', why: 'outbound texting is turned off on your account', todo: 'Call them back. Contact your provider today.', call_back: true, retry_text: false, every_text: true },
    30010: { kind: 'account', why: 'the message price was above your max price setting', todo: 'Call them back. Raise or remove the max price.', call_back: true, retry_text: true },
    30044: { kind: 'account', why: 'trial accounts can only send short messages', todo: 'Call them back. Upgrade the account before going live.', call_back: true, retry_text: false, every_text: true },
  };

  function explain(code, status) {
    const c = code === null || code === undefined || code === '' ? null : Number(code);
    const hit = c !== null && CODES[c];
    if (hit) return { code: c, ...hit, every_text: !!hit.every_text };
    if (status === 'unconfirmed') return { code: c, kind: 'unconfirmed', why: 'no delivery confirmation came back yet', todo: 'If it matters, call them. Some carriers never confirm, so this is a warning, not a failure.', call_back: true, retry_text: false, every_text: false };
    return { code: c, kind: 'unknown', why: c ? 'Twilio error ' + c : 'the carrier did not say why', todo: 'Call them back. Then open this message in the Twilio log for details.', call_back: true, retry_text: false, every_text: false };
  }

  function normStatus(s) { return String(s || '').trim().toLowerCase(); }
  function isFinal(s) { s = normStatus(s); return FINAL_OK.includes(s) || FINAL_BAD.includes(s) || s === 'canceled'; }

  // E.164 to a readable US number. Others pass through.
  function pretty(num) {
    const s = String(num || '');
    const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(s);
    return m ? '(' + m[1] + ') ' + m[2] + '-' + m[3] : (s || 'unknown number');
  }

  // Time in the business's timezone, never the server's.
  function localTime(ms, tz) {
    try {
      return new Intl.DateTimeFormat('en-US', { timeZone: tz || 'UTC', weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(ms));
    } catch (e) { return new Date(ms).toISOString(); }
  }

  function parseTime(v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return v;
    const ms = Date.parse(v);
    return isFinite(ms) ? ms : null;
  }

  function alertText(a, settings) {
    const s = settings || {};
    const head = a.status === 'unconfirmed' ? 'Text NOT confirmed' : 'Text NOT delivered';
    const when = a.at_ms ? ' (' + localTime(a.at_ms, s.timezone) + ')' : '';
    let t = head + ' to ' + pretty(a.to) + when + '. Why: ' + a.why + '. Do this: ' + a.todo;
    if (a.every_text) t += ' This blocks every text from ' + pretty(a.from) + ', not just this one.';
    if (a.code) t += ' Twilio code ' + a.code + '.';
    if (a.sid) t += ' Message ' + a.sid + '.';
    if (s.business_name) t = '[' + s.business_name + '] ' + t;
    return t;
  }

  function makeAlert(m, status, settings) {
    const ex = explain(m.code, status);
    const a = { sid: m.sid || null, to: m.to || null, from: m.from || null, status, code: ex.code, kind: ex.kind,
      why: ex.why, todo: ex.todo, call_back: ex.call_back, retry_text: ex.retry_text, every_text: ex.every_text,
      at_ms: m.at_ms || null };
    a.text = alertText(a, settings);
    return a;
  }

  // Drop old dedupe keys so static data does not grow forever.
  function prune(map, nowMs, keepHours) {
    const out = {};
    const cut = nowMs - (keepHours || 48) * 3600000;
    for (const k of Object.keys(map || {})) if (map[k] >= cut) out[k] = map[k];
    return out;
  }

  // ---- Path 1: Twilio status callback (real time) ----
  // body: the form fields Twilio posts (MessageSid, MessageStatus, ErrorCode, To, From).
  // state: { alerted: { key: ms } } from workflow static data. Returns { action, alert?, state }.
  // Non-final statuses are ignored, so callbacks that arrive out of order ("sent" after "undelivered") cannot undo anything.
  function onCallback(body, state, settings, nowMs) {
    const b = body || {};
    const st = { alerted: prune((state && state.alerted) || {}, nowMs) };
    const sid = b.MessageSid || b.SmsSid || null;
    const status = normStatus(b.MessageStatus || b.SmsStatus);
    if (!sid || !status) return { action: 'ignored', reason: 'not a message status callback', state: st };
    const s = settings || {};
    // One switch decides who alerts on failures. Off = the sweep does it, and callbacks are just acknowledged.
    if (s.realtime_callbacks === false) return { action: 'ignored', reason: 'realtime_callbacks is off, the sweep will catch it', sid, status, state: st };
    if (s.only_from && b.From && b.From !== s.only_from) return { action: 'ignored', reason: 'different sender', sid, status, state: st };
    if (FINAL_OK.includes(status)) return { action: 'delivered', sid, status, state: st };
    if (!FINAL_BAD.includes(status)) return { action: 'ignored', reason: 'not final yet', sid, status, state: st };
    const key = sid + ':bad';
    if (st.alerted[key]) return { action: 'duplicate', sid, status, state: st };
    st.alerted[key] = nowMs;
    const alert = makeAlert({ sid, to: b.To, from: b.From, code: b.ErrorCode, at_ms: nowMs }, status, s);
    return { action: 'alert', sid, status, alert, state: st };
  }

  // ---- Path 2: sweep of Twilio's own message log (backup, and catches texts that never confirm) ----
  // messages: the "messages" array from GET /Messages.json (snake_case fields).
  // state: { alerted: {...}, swept: { key: ms } }.
  function sweep(messages, state, settings, nowMs) {
    const s = settings || {};
    const unconfirmedMin = Number(s.unconfirmed_minutes) > 0 ? Number(s.unconfirmed_minutes) : 20;
    const graceMin = Number(s.callback_grace_minutes) >= 0 ? Number(s.callback_grace_minutes) : 10;
    const lookMin = Number(s.lookback_minutes) > 0 ? Number(s.lookback_minutes) : 180;
    const st = { alerted: prune((state && state.alerted) || {}, nowMs), swept: prune((state && state.swept) || {}, nowMs) };
    const alerts = [], counts = { checked: 0, delivered: 0, in_flight: 0, failed: 0, unconfirmed: 0, skipped: 0, already_alerted: 0, waiting_for_callback: 0 };
    for (const m of messages || []) {
      const dir = String(m.direction || '');
      if (!dir.startsWith('outbound')) { counts.skipped++; continue; }
      if (s.only_from && m.from !== s.only_from) { counts.skipped++; continue; }
      const created = parseTime(m.date_created), sent = parseTime(m.date_sent), updated = parseTime(m.date_updated);
      const born = sent || created;
      if (born === null || born < nowMs - lookMin * 60000) { counts.skipped++; continue; }
      counts.checked++;
      const status = normStatus(m.status);
      const sid = m.sid;
      if (FINAL_OK.includes(status)) { counts.delivered++; continue; }
      if (FINAL_BAD.includes(status)) {
        counts.failed++;
        const key = sid + ':bad';
        if (st.alerted[key] || st.swept[key]) { counts.already_alerted++; continue; }
        // If real-time callbacks are on, give the callback path time to alert first, so the owner gets one alert, not two.
        if (s.realtime_callbacks && (updated || born) > nowMs - graceMin * 60000) { counts.waiting_for_callback++; continue; }
        st.swept[key] = nowMs;
        alerts.push(makeAlert({ sid, to: m.to, from: m.from, code: m.error_code, at_ms: born }, status, s));
        continue;
      }
      if (IN_FLIGHT.includes(status)) {
        counts.in_flight++;
        if (s.alert_unconfirmed === false) continue;
        if (born > nowMs - unconfirmedMin * 60000) continue;
        const key = sid + ':unconfirmed';
        if (st.swept[key]) { counts.already_alerted++; continue; }
        st.swept[key] = nowMs;
        counts.unconfirmed++;
        alerts.push(makeAlert({ sid, to: m.to, from: m.from, code: null, at_ms: born }, 'unconfirmed', s));
        continue;
      }
      counts.skipped++;
    }
    // Many failures for the same "every text" reason: one headline the owner cannot miss.
    const systemic = {};
    for (const a of alerts) if (a.every_text) systemic[a.kind + ':' + a.code] = (systemic[a.kind + ':' + a.code] || 0) + 1;
    let headline = null;
    const worst = Object.entries(systemic).sort((x, y) => y[1] - x[1])[0];
    if (worst && worst[1] >= 2) {
      const a = alerts.find(x => x.kind + ':' + x.code === worst[0]);
      headline = (s.business_name ? '[' + s.business_name + '] ' : '') + worst[1] + ' texts failed for the same reason: ' + a.why + '. ' + a.todo;
    }
    return { alerts, headline, counts, state: st };
  }

  // Query for the sweep: Twilio filters by date sent with a "DateSent>" parameter (GMT).
  function sweepQuery(settings, nowMs) {
    const lookMin = Number((settings || {}).lookback_minutes) > 0 ? Number(settings.lookback_minutes) : 180;
    const q = { 'DateSent>': new Date(nowMs - lookMin * 60000).toISOString().replace(/\.\d{3}Z$/, 'Z'), PageSize: 1000 };
    if (settings && settings.only_from) q.From = settings.only_from;
    return q;
  }

  // ---- Path 3: before you text (optional Twilio Lookup line type check) ----
  // lookup: the JSON from GET https://lookups.twilio.com/v2/PhoneNumbers/{n}?Fields=line_type_intelligence
  const TEXTABLE = { mobile: 'yes', nonFixedVoip: 'yes', fixedVoip: 'maybe', personal: 'maybe', unknown: 'maybe', tollFree: 'maybe',
    landline: 'no', voicemail: 'no', pager: 'no', premium: 'no', sharedCost: 'no', uan: 'no' };
  function precheck(lookup) {
    const l = lookup || {};
    if (l.valid === false) return { can_text: false, verdict: 'no', line_type: null, say: 'Not a valid phone number. Check it before you text or call.' };
    const lti = l.line_type_intelligence || {};
    const type = lti.type || null;
    if (!type) return { can_text: true, verdict: 'maybe', line_type: null, say: 'Line type unknown. Text, and watch the delivery result.' };
    const v = TEXTABLE[type] || 'maybe';
    const say = v === 'yes' ? 'Mobile-type number. Text away.'
      : v === 'no' ? 'This is a ' + type + ' number. It cannot get texts. Call them back instead.'
      : 'This is a ' + type + ' number. Texts may not arrive. Text, and call if it does not deliver.';
    return { can_text: v !== 'no', verdict: v, line_type: type, carrier: lti.carrier_name || null, say };
  }

  // ---- Demo data: a fake Twilio message log, times relative to now. Fake 555 numbers only. ----
  // Same shape as GET /2010-04-01/Accounts/{sid}/Messages.json -> messages[].
  function demoLog(nowMs, fromNumber) {
    const from = fromNumber || '+15550100100';
    const t = min => new Date(nowMs - min * 60000).toUTCString().replace('GMT', '+0000');
    const row = (n, to, status, code, minAgo, extra) => Object.assign({
      sid: 'SMdemo' + String(n).padStart(28, '0'), direction: 'outbound-api', from, to, status,
      error_code: code, date_created: t(minAgo), date_sent: status === 'queued' ? null : t(minAgo), date_updated: t(Math.max(0, minAgo - 1)),
      body: 'Sorry we missed your call. How can we help?' }, extra || {});
    return [
      row(1, '+15550100111', 'delivered', null, 50),
      row(2, '+15550100122', 'undelivered', 30006, 42),
      row(3, '+15550100133', 'undelivered', 30034, 35),
      row(4, '+15550100144', 'undelivered', 30034, 33),
      row(5, '+15550100155', 'failed', 30007, 28),
      row(6, '+15550100166', 'sent', null, 45),
      row(7, '+15550100177', 'sent', null, 3),
      row(8, '+15550100188', 'undelivered', 30003, 15),
      row(9, '+15550100199', 'received', null, 20, { direction: 'inbound', from: '+15550100199', to: from }),
      row(10, '+15550100110', 'undelivered', 30006, 400),
    ];
  }

  // Demo Lookup: fake line types for fake numbers, same shape as Twilio Lookup v2.
  function demoLookup(num) {
    const n = String(num || '');
    const valid = /^\+1555\d{7}$/.test(n);
    const last = n.slice(-1);
    const type = !valid ? null : ({ '2': 'landline', '6': 'fixedVoip', '9': 'nonFixedVoip' })[last] || 'mobile';
    return { phone_number: n, valid, line_type_intelligence: valid ? { type, carrier_name: 'Demo Carrier', error_code: null } : null };
  }

  return { CODES, FINAL_OK, FINAL_BAD, IN_FLIGHT, explain, isFinal, normStatus, pretty, localTime, alertText, makeAlert,
    onCallback, sweep, sweepQuery, precheck, prune, parseTime, demoLog, demoLookup };
})();
if (typeof module !== 'undefined') module.exports = TD;
