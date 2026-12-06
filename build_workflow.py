#!/usr/bin/env python3
"""Build an importable n8n workflow.json for the text delivery watchdog.

The rules live in logic.js. This script pastes that same file into the Code nodes,
so the workflow, test_logic.js, and the browser demo run the same code.
Only core n8n nodes: Webhook, Schedule Trigger, Code, Switch, IF, HTTP Request, Respond to Webhook, No Op, Sticky Note.
"""

import json
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "workflow.json"
LIB = (HERE / "logic.js").read_text().replace("if (typeof module !== 'undefined') module.exports = TD;\n", "")

SETTINGS_JS = r"""// EDIT THESE. Demo mode works with no accounts (fake 555 numbers, a fake Twilio log).
const settings = {
  business_name: 'Demo Plumbing',            // shown at the start of each alert
  timezone: 'America/New_York',              // IANA name. Alert times are shown in this zone, never the server's.

  demo_mode: true,                           // true = fake Twilio log and fake Lookup. Set false to use your Twilio account.
  twilio_account_sid: 'ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', // your Account SID (also put it in the Twilio credential)
  only_from: '',                             // your text-back number in E.164, like +15551234567. Empty = watch every number on the account.

  alert_webhook_url: '',                     // Slack or Discord incoming webhook, or any URL that takes a JSON POST. Empty = skip.
                                             // Do NOT alert over the same SMS number. If texts are failing, that alert fails too.
  realtime_callbacks: false,                 // true once your sends set StatusCallback to the Twilio Status Callback URL below.
  callback_grace_minutes: 10,                // with callbacks on, the sweep waits this long before it alerts as a backup
  unconfirmed_minutes: 20,                   // a text still "sent" after this long gets a soft warning
  alert_unconfirmed: true,                   // false = only alert on real failures
  lookback_minutes: 180,                     // how far back each sweep reads the Twilio log
};
function ran(name) { try { return $(name).isExecuted; } catch (e) { return false; } }
let kind = 'sweep', input = {};
if (ran('Twilio Status Callback')) { kind = 'callback'; input = $('Twilio Status Callback').first().json.body || {}; }
else if (ran('Before You Text')) { kind = 'precheck'; const j = $('Before You Text').first().json; input = Object.assign({}, j.query || {}, j.body || {}); }
else if (ran('Sweep Now')) { kind = 'sweep'; input = { asked: true }; }
return [{ json: { kind, settings, input, now_ms: Date.now() } }];
"""

CALLBACK_JS = LIB + r"""
// Twilio posts here every time a message changes status. Only final failures alert.
const j = $input.first().json;
const sd = $getWorkflowStaticData('global');
const r = TD.onCallback(j.input, { alerted: sd.alerted }, j.settings, j.now_ms);
sd.alerted = r.state.alerted;
return [{ json: { action: r.action, reason: r.reason || null, sid: r.sid || null, status: r.status || null, alert: r.alert || null } }];
"""

DEMO_LOG_JS = LIB + r"""
// Demo mode: a fake Twilio message log, same shape as GET /Messages.json.
const j = $input.first().json;
return [{ json: { messages: TD.demoLog(j.now_ms, j.settings.only_from || undefined) } }];
"""

SWEEP_JS = LIB + r"""
// Reads Twilio's own log, so it also catches texts whose status callback never reached you.
const j = $('Settings').first().json;
const page = $input.first().json || {};
const sd = $getWorkflowStaticData('global');
const r = TD.sweep(page.messages || [], { alerted: sd.alerted, swept: sd.swept }, j.settings, j.now_ms);
sd.alerted = r.state.alerted; sd.swept = r.state.swept;
return [{ json: { asked: !!j.input.asked, headline: r.headline, counts: r.counts, alerts: r.alerts, demo_mode: !!j.settings.demo_mode } }];
"""

SPLIT_JS = r"""// One item per alert (headline first), ready for any channel.
const r = $input.first().json;
const out = [];
if (r.headline) out.push({ json: { text: r.headline, headline: true } });
for (const a of r.alerts || []) out.push({ json: { text: a.text, alert: a } });
return out;
"""

DEMO_LOOKUP_JS = LIB + r"""
// Demo mode: fake line types (numbers ending in 2 are landlines, 6 fixed VoIP, 9 non-fixed VoIP).
const j = $input.first().json;
return [{ json: TD.demoLookup(j.input.to) }];
"""

DECIDE_JS = LIB + r"""
// Text, or call back? Landlines cannot get texts. A failed lookup never blocks you from texting.
const j = $('Settings').first().json;
const l = $input.first().json || {};
const r = l.error ? { can_text: true, verdict: 'maybe', line_type: null, say: 'Lookup failed. Text, and watch the delivery result.', lookup_error: true } : TD.precheck(l);
return [{ json: Object.assign({ to: j.input.to || null }, r) }];
"""

STICKY = """## Text delivery watchdog (No BS AI)
"Sent" is not "delivered". Your missed-call text can say sent and never arrive: landline, A2P not approved, carrier filter, phone off.
This tells a person, in plain English, with what to do next (usually: call them back).

**Every 5 Minutes / Sweep Now**: reads your Twilio message log. Failed texts and texts never confirmed get one alert each.
**Twilio Status Callback**: real time. Put its Production URL as StatusCallback on your sends. Only final states alert.
**Before You Text** (optional): Twilio Lookup line type. Landline? Call back instead of texting.

Setup: 1) Edit Settings. 2) Add a Twilio credential to the 2 HTTP nodes, set demo_mode false. 3) Publish.
Alerts go to alert_webhook_url (Slack, Discord, any JSON URL) and to Your Alert Goes Here. Not over SMS.
Want it set up on your number? DM SETUP to @nobsaiHQ on X
"""


def nid():
    return str(uuid.uuid4())


def node(name, typ, typver, x, y, parameters, **extra):
    n = {"id": nid(), "name": name, "type": typ, "typeVersion": typver, "position": [x, y], "parameters": parameters}
    n.update(extra)
    return n


def hook(name, path, x, y, method="POST"):
    p = {"httpMethod": method, "path": path, "responseMode": "responseNode", "options": {}}
    return node(name, "n8n-nodes-base.webhook", 2, x, y, p, webhookId=nid())


def cond_if(name, x, y, expr):
    return node(name, "n8n-nodes-base.if", 2, x, y, {
        "conditions": {
            "options": {"caseSensitive": True, "leftValue": "", "typeValidation": "loose"},
            "conditions": [{"id": nid(), "leftValue": expr, "rightValue": True,
                            "operator": {"type": "boolean", "operation": "true", "singleValue": True}}],
            "combinator": "and",
        },
        "options": {},
    })


def switch_rule(key):
    return {
        "conditions": {
            "options": {"caseSensitive": True, "leftValue": "", "typeValidation": "strict"},
            "conditions": [{"id": nid(), "leftValue": "={{ $json.kind }}", "rightValue": key,
                            "operator": {"type": "string", "operation": "equals"}}],
            "combinator": "and",
        },
        "renameOutput": True,
        "outputKey": key,
    }


def code(name, x, y, js):
    return node(name, "n8n-nodes-base.code", 2, x, y, {"jsCode": js})


def main():
    cbk = hook("Twilio Status Callback", "text-status", 0, 160)
    sched = node("Every 5 Minutes", "n8n-nodes-base.scheduleTrigger", 1.2, 0, 340,
                 {"rule": {"interval": [{"field": "minutes", "minutesInterval": 5}]}})
    sweep_now = hook("Sweep Now", "text-sweep", 0, 520, method="GET")
    pre = hook("Before You Text", "text-precheck", 0, 700)
    settings = code("Settings", 240, 430, SETTINGS_JS)
    which = node("Which Path?", "n8n-nodes-base.switch", 3.2, 480, 430, {
        "rules": {"values": [switch_rule("callback"), switch_rule("sweep"), switch_rule("precheck")]},
        "options": {},
    })
    # callback path
    check_cb = code("Check Callback", 740, 120, CALLBACK_JS)
    reply_twilio = node("Reply 200 to Twilio", "n8n-nodes-base.respondToWebhook", 1.1, 980, 120,
                        {"respondWith": "noData", "options": {"responseCode": 200}})
    cb_alert = cond_if("Failed?", 1220, 120, "={{ !!$json.alert }}")
    cb_item = code("Callback Alert Item", 1460, 100,
                   "const a = $input.first().json.alert;\nreturn [{ json: { text: a.text, alert: a } }];\n")
    # sweep path
    demo_q = cond_if("Demo Mode?", 740, 400, "={{ $json.settings.demo_mode === true }}")
    demo_log = code("Demo Message Log", 980, 320, DEMO_LOG_JS)
    list_msgs = node("Twilio: List Messages", "n8n-nodes-base.httpRequest", 4.2, 980, 480, {
        "method": "GET",
        "url": "=https://api.twilio.com/2010-04-01/Accounts/{{ $json.settings.twilio_account_sid }}/Messages.json",
        "authentication": "predefinedCredentialType",
        "nodeCredentialType": "twilioApi",
        "sendQuery": True,
        "specifyQuery": "json",
        "jsonQuery": "={{ JSON.stringify(Object.assign({ 'DateSent>': new Date($json.now_ms - ($json.settings.lookback_minutes || 180) * 60000).toISOString().replace(/\\.\\d{3}Z$/, 'Z'), PageSize: 1000 }, $json.settings.only_from ? { From: $json.settings.only_from } : {})) }}",
        "options": {},
    })
    check_log = code("Check Messages", 1220, 400, SWEEP_JS)
    asked = cond_if("Sweep Now Asked?", 1460, 300, "={{ $json.asked === true }}")
    reply_sweep = node("Reply: Sweep Report", "n8n-nodes-base.respondToWebhook", 1.1, 1700, 280, {
        "respondWith": "json", "responseBody": "={{ JSON.stringify($json, null, 2) }}", "options": {"responseCode": 200}})
    split = code("One Item per Alert", 1460, 480, SPLIT_JS)
    # precheck path
    demo_l = cond_if("Demo Lookup?", 740, 720, "={{ $json.settings.demo_mode === true }}")
    demo_lookup = code("Demo Lookup", 980, 660, DEMO_LOOKUP_JS)
    lookup = node("Twilio Lookup: Line Type", "n8n-nodes-base.httpRequest", 4.2, 980, 820, {
        "method": "GET",
        "url": "=https://lookups.twilio.com/v2/PhoneNumbers/{{ encodeURIComponent($json.input.to || '') }}",
        "authentication": "predefinedCredentialType",
        "nodeCredentialType": "twilioApi",
        "sendQuery": True,
        "queryParameters": {"parameters": [{"name": "Fields", "value": "line_type_intelligence"}]},
        "options": {},
    }, onError="continueRegularOutput")
    decide = code("Text or Call Back?", 1220, 720, DECIDE_JS)
    reply_pre = node("Reply: Can I Text?", "n8n-nodes-base.respondToWebhook", 1.1, 1460, 720, {
        "respondWith": "json", "responseBody": "={{ JSON.stringify($json) }}", "options": {"responseCode": 200}})
    # alerts out
    url_set = cond_if("Alert URL Set?", 1700, 480, "={{ !!$('Settings').first().json.settings.alert_webhook_url }}")
    send = node("Send Alert (Slack, Discord, any URL)", "n8n-nodes-base.httpRequest", 4.2, 1940, 420, {
        "method": "POST",
        "url": "={{ $('Settings').first().json.settings.alert_webhook_url }}",
        "sendBody": True,
        "specifyBody": "json",
        "jsonBody": "={{ JSON.stringify({ text: $json.text, content: $json.text, alert: $json.alert || null }) }}",
        "options": {},
    }, onError="continueRegularOutput")
    yours = node("Your Alert Goes Here", "n8n-nodes-base.noOp", 1, 1940, 600, {})
    sticky = node("Read Me", "n8n-nodes-base.stickyNote", 1, -60, -330,
                  {"content": STICKY, "height": 420, "width": 760})

    nodes = [cbk, sched, sweep_now, pre, settings, which, check_cb, reply_twilio, cb_alert, cb_item,
             demo_q, demo_log, list_msgs, check_log, asked, reply_sweep, split,
             demo_l, demo_lookup, lookup, decide, reply_pre, url_set, send, yours, sticky]
    conns = {}

    def link(a, b, out=0):
        c = conns.setdefault(a["name"], {"main": []})
        while len(c["main"]) <= out:
            c["main"].append([])
        c["main"][out].append({"node": b["name"], "type": "main", "index": 0})

    for h in (cbk, sched, sweep_now, pre):
        link(h, settings)
    link(settings, which)
    link(which, check_cb, 0)
    link(which, demo_q, 1)
    link(which, demo_l, 2)
    link(check_cb, reply_twilio)
    link(reply_twilio, cb_alert)
    link(cb_alert, cb_item, 0)
    link(cb_item, url_set)
    link(cb_item, yours)
    link(demo_q, demo_log, 0)
    link(demo_q, list_msgs, 1)
    link(demo_log, check_log)
    link(list_msgs, check_log)
    link(check_log, asked)
    link(check_log, split)
    link(asked, reply_sweep, 0)
    link(split, url_set)
    link(split, yours)
    link(url_set, send, 0)
    link(demo_l, demo_lookup, 0)
    link(demo_l, lookup, 1)
    link(demo_lookup, decide)
    link(lookup, decide)
    link(decide, reply_pre)

    wf = {
        "name": "Text Delivery Watchdog: know when a missed-call text never arrived (No BS AI template)",
        "nodes": nodes,
        "connections": conns,
        "active": False,
        "settings": {"executionOrder": "v1"},
        "meta": {"templateCredsSetupCompleted": True, "builtBy": "No BS AI"},
        "tags": [],
    }
    OUT.write_text(json.dumps(wf, indent=2) + "\n")
    print(f"Wrote {OUT} with {len(nodes)} nodes")


if __name__ == "__main__":
    main()
