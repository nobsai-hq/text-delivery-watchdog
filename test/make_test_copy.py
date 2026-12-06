#!/usr/bin/env python3
"""Write test/workflow-test.json and test/cred-test.json for a local end-to-end run.

Same workflow, pointed at test/fake-twilio.js on localhost:7788 with a fake Twilio credential,
demo_mode off, realtime_callbacks on, alerts posted to the fake inbox, and no schedule trigger
(so a timer cannot fire in the middle of the test). Fixed ids so the CLI can publish it.
"""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
wf = json.loads((HERE.parent / "workflow.json").read_text())
CRED = {"id": "twTestCred000001", "name": "Twilio (fake, test only)"}
wf["nodes"] = [n for n in wf["nodes"] if n["type"] != "n8n-nodes-base.scheduleTrigger"]
wf["connections"].pop("Every 5 Minutes", None)
for n in wf["nodes"]:
    if n["type"] == "n8n-nodes-base.httpRequest":
        p = n["parameters"]
        p["url"] = p["url"].replace("https://api.twilio.com", "http://localhost:7788").replace("https://lookups.twilio.com", "http://localhost:7788")
        if p.get("nodeCredentialType") == "twilioApi":
            n["credentials"] = {"twilioApi": CRED}
    if n["name"] == "Settings":
        js = n["parameters"]["jsCode"]
        for a, b in [("demo_mode: true,", "demo_mode: false,"),
                     ("twilio_account_sid: 'ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',", "twilio_account_sid: 'ACtest0000000000000000000000000000',"),
                     ("only_from: '',", "only_from: '+15550100100',"),
                     ("alert_webhook_url: '',", "alert_webhook_url: 'http://localhost:7788/alert',"),
                     ("realtime_callbacks: false,", "realtime_callbacks: true,")]:
            assert a in js, a
            js = js.replace(a, b)
        n["parameters"]["jsCode"] = js
wf["id"] = "tdWatchdogTest01"
wf["name"] = "Text Delivery Watchdog (local test copy)"
(HERE / "workflow-test.json").write_text(json.dumps([wf], indent=2))
cred = [{"id": CRED["id"], "name": CRED["name"], "type": "twilioApi",
         "data": {"authType": "authToken", "accountSid": "ACtest0000000000000000000000000000", "authToken": "test-token"}}]
(HERE / "cred-test.json").write_text(json.dumps(cred, indent=2))
print("wrote test/workflow-test.json and test/cred-test.json (fake Twilio on :7788)")
