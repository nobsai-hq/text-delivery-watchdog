# How to test this template

No accounts or keys are needed. Phone numbers are fake 555 numbers, and the Twilio API is a local fake.

## 1. Logic tests (no n8n needed)

```
node test_logic.js
```

Covers the callback rules (only final states alert, one alert per message, out-of-order and repeated callbacks, `only_from`, `realtime_callbacks` off), the sweep (failed, unconfirmed, already alerted, grace window for callbacks, lookback, bad dates, the A2P headline), the Twilio `DateSent>` query, the Lookup line-type check, alert times in the business timezone, and a property test: 3,000 random orders and repeats of callbacks for one message never give more than one alert.

## 2. End to end on a local n8n

```
node test/fake-twilio.js &                       # fake Twilio API + alert inbox on :7788
python3 test/make_test_copy.py                   # writes test/workflow-test.json and test/cred-test.json
n8n import:credentials --input=test/cred-test.json
n8n import:workflow --input=test/workflow-test.json
n8n publish:workflow --id=tdWatchdogTest01
N8N=http://localhost:5678 node test/n8n_e2e.js
```

The test copy points both HTTP nodes at the fake API, uses a fake Twilio credential (the fake checks the Basic auth header), turns `demo_mode` off and `realtime_callbacks` on, posts alerts to the fake inbox, and drops the 5 minute timer so it cannot fire mid-test.

| Request | Expected |
|---|---|
| Callback: queued, sent, delivered | 200, empty body, no alert |
| Callback: undelivered 30006 | 200 fast, one alert: landline, call them back |
| Same failure again, then a late "sent" | no second alert |
| Callback: failed 30034 | alert says it blocks every text |
| Callback from a different sender | ignored (`only_from`) |
| Sweep with 10 log rows | skips the one the callback already alerted, waits on a 3 minute old failure, alerts on 30007, two 30034s, and a text "sent" 45 minutes ago, plus one A2P headline |
| Sweep request | Basic auth accepted, `DateSent>` 3 hours back in GMT, `PageSize=1000`, `From` filter |
| Second sweep | no repeat alerts |
| The 3 minute old failure, 15 minutes later, no callback came | the sweep alerts as a backup |
| Before You Text: landline, mobile, fixed VoIP, bad number | no, yes, maybe, no |
| Before You Text with Lookup returning HTTP 500 | 200, "maybe", never blocks the text |
| 20 failure callbacks at once | all 200, 20 alerts |

To run against the untouched `workflow.json` (demo mode, no fake server): import and publish it, then `DEMO=1 node test/n8n_e2e.js`.

To try one by hand:

```
curl http://localhost:5678/webhook/text-sweep
curl -X POST http://localhost:5678/webhook/text-status -d 'MessageSid=SM1&MessageStatus=undelivered&ErrorCode=30006&To=%2B15550100122&From=%2B15550100100'
curl -X POST -H 'content-type: application/json' -d '{"to":"+15550100122"}' http://localhost:5678/webhook/text-precheck
```

## 3. Demo page

```
npm i --no-save puppeteer-core
node test/page_test.js                                            # local copy of the page
node test/page_test.js https://text-delivery-watchdog.nobsai.com  # live page
```

Clicks the sweep, the callbacks, the Lookup callers, and the error code list, and checks: 6 alerts and the A2P headline, no repeat on the second sweep, unconfirmed warnings toggle, no alert for queued, sent, delivered, one alert for undelivered, no network requests after load, no script errors, no forms, no em dash, CTA and repo link present.

## Results

Run Sun Dec 6, 2026, about 8:35 to 8:55 AM America/Phoenix (MST), on a local self-hosted n8n 2.49.8 on Linux (SQLite, task runners on).

- `node test_logic.js`: 49 of 49 passed, including the 3,000-run property test.
- `test/n8n_e2e.js` against the test copy and the fake Twilio API: 26 of 26 passed (every row in the table above). Status callbacks answered in about 50 to 160 ms.
- Run log check (n8n's execution database): all 128 test runs on that instance succeeded.
- Fresh import: on a new n8n 2.49.8 data folder, `workflow.json` downloaded back from GitHub (byte-identical to this repo), published untouched: `DEMO=1 node test/n8n_e2e.js` passed 6 of 6. The 5 minute Schedule Trigger then fired on its own (8:50 AM MST) and that run succeeded. It sent no new alerts because Sweep Now had already alerted the same demo messages, which is the dedupe working.
- `test/page_test.js` in headless Chrome: 25 of 25 on the local page, and 25 of 25 on the live page at https://text-delivery-watchdog.nobsai.com.
- Live page, `/health` (both hosts), the GitHub repo, and raw `workflow.json` returned HTTP 200.

Found in testing (known limit, documented in the README):

- The "already alerted" list is n8n workflow static data. Parallel runs each load and save it, and the last save wins. 20 failure callbacks in the same instant all got their alert, but a sweep 15 minutes later sent a second alert for 19 of them. The same failure posted 5 times in the same instant gave 5 alerts (Twilio normally posts each status once). For a few texts an hour this is unlikely. For bursts, keep `realtime_callbacks: false` (sweep runs one at a time), or move the list to a Data Table or Postgres.
- Because of that, the first design (callbacks and sweep both alert, always) was changed: one setting, `realtime_callbacks`, now decides who alerts on failures.

## Not tested yet

- A live Twilio account. The message list and Lookup requests follow Twilio's docs (`GET /2010-04-01/Accounts/{sid}/Messages.json` with `DateSent>`, `GET https://lookups.twilio.com/v2/PhoneNumbers/{n}?Fields=line_type_intelligence`) and were run against a fake that copies those shapes, not against Twilio.
- Real status callbacks from Twilio, real carrier failures, and real error codes on real numbers. Error code meanings come from Twilio's error docs.
- A real Slack or Discord webhook. The alert POST was checked against the fake inbox only.
- A long run of the Schedule Trigger. It was seen firing once on its own, not watched for hours.
- n8n Cloud. It should work (core nodes only, no `require`), but it was not run there.
- n8n versions other than 2.49.8, and queue mode with several workers.
- More than 1,000 messages in the lookback window (only one page is read).

If you run any of these, add the results here.
