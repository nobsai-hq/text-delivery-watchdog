# Text Delivery Watchdog for n8n (know when a missed-call text never arrived)

A free n8n workflow for one blind spot: **your missed-call text says "sent", but did it arrive?** It reads what Twilio really did with each text. When a text fails (landline, A2P registration not approved, carrier filter, phone off) or never gets confirmed, a person gets one plain-English alert with what to do next. Usually: call them back.

Only core n8n nodes: Webhook, Schedule Trigger, Code, Switch, IF, HTTP Request, Respond to Webhook, No Op. Demo mode needs no accounts (fake Twilio log, fake 555 numbers).

Live demo (runs in your browser, sends nothing): https://text-delivery-watchdog.nobsai.com

## The problem

The send node only tells you Twilio accepted the text. Whether the phone got it comes later. Most text-back flows never look.

- On the n8n forum, after testing a missed-call text-back: "A test call from a landline produced a "sent" SMS that went nowhere." and "US numbers need A2P 10DLC registration, or texts get filtered." (Huzaifa1, Oct 21, 2026) https://community.n8n.io/t/i-built-a-missed-call-text-back-in-n8n-for-an-hvac-style-setup-three-calls-got-no-text-heres-why/323312
- Another builder had to add a delivery status webhook "so now a failed delivery gets flagged with the actual error code instead of quietly sitting there marked sent." (Kashish_Rathore1, Aug 4, 2026) https://community.n8n.io/t/miscall-auto-reply-workflow-improvements-feedback-is-welcomed/306093
- On X: "A home service owner swore his missed call text back in GoHighLevel worked. Workflow history looked fine. Most customers never got a text, the number wasn't A2P registered and carriers were filtering it." (@mikwebsolutions, Nov 2, 2026) https://x.com/mikwebsolutions/status/2117135874953740527
- "If the registration isn't approved, the workflow runs, says sent, and no US text arrives." (@arnavshr09, Nov 18, 2026) https://x.com/arnavshr09/status/2123023696873074997
- "US texts from GoHighLevel not delivering?" (@theblaqguy_01, Nov 25, 2026) https://x.com/theblaqguy_01/status/2125500029171564654

Why it stays hidden:

1. **"Sent" is not "delivered".** Delivered, undelivered, and failed arrive later, by status callback or in the message log.
2. **Nobody complains.** A caller who never got your text does not call to say so. They call the next company.
3. **Some failures hit every text.** If A2P registration is not approved, every US text from that number fails, and the workflow still looks green.
4. **Alerting by SMS does not help.** If your texts are failing, an SMS alert to the owner fails too.

## What this workflow does

- **Every 5 Minutes** (and a **Sweep Now** GET webhook for testing): reads your Twilio message log for the last 3 hours. Every failed or undelivered text gets one alert. A text still "sent" after 20 minutes gets a soft warning, because some carriers never confirm delivery. Two or more failures for the same account-wide reason (like A2P) get one headline on top.
- **Twilio Status Callback** (optional, real time): set StatusCallback on your sends to this webhook's Production URL. It answers 200 right away. Only final states count, so callbacks that repeat or arrive out of order ("sent" after "undelivered") cannot cause a second alert. The sweep stays on as a backup and waits 10 minutes before it alerts on a failure, so the callback goes first.
- **Before You Text** (optional): POST `{"to": "+15551234567"}`. It asks Twilio Lookup for the line type. Landline: do not text, call back. If Lookup is down, it says "maybe" and never blocks the text.
- **Plain-English reasons** for the Twilio errors a text-back hits: 30006 landline, 30034 and 30035 A2P registration, 30032 toll-free not verified, 30007 filtered, 30003 phone off, 30005 unknown number, 21610 opted out, rate limits, account problems. Unknown codes still alert. (Twilio says not to branch on error codes in code, so the codes only change the wording, never whether you get an alert.)
- **Alerts go to** `alert_webhook_url` (Slack, Discord, or any URL that takes a JSON POST with `text` and `content`), and to **Your Alert Goes Here** for email, Telegram, or a CRM task.

Example alert:

```
[Demo Plumbing] Text NOT delivered to (555) 010-0133 (Sun 10:03 AM). Why: your number is not registered for US business texting (A2P 10DLC). Do this: Call them back now. Then finish A2P registration. Until it is approved, no US text from this number will arrive. This blocks every text from (555) 010-0100, not just this one. Twilio code 30034.
```

## Setup

1. Import `workflow.json` into n8n.
2. Open **Settings** and set `business_name`, `timezone` (alert times use it, not the server clock), `only_from` (your text-back number), and `alert_webhook_url`.
3. Try it as is: publish, then open `GET /webhook/text-sweep`. Demo mode returns a report with 6 sample alerts from a fake log.
4. Go live: add a **Twilio API** credential to **Twilio: List Messages** (and **Twilio Lookup: Line Type** if you want the pre-check), put your Account SID in `twilio_account_sid`, and set `demo_mode: false`.
5. Optional, real time: set `StatusCallback` on each send (or on your Messaging Service) to the Production URL of **Twilio Status Callback**, then set `realtime_callbacks: true`.
6. Optional: call **Before You Text** from your missed-call flow before it sends the text.

## Good to know

- **Who alerts.** `realtime_callbacks: false` (default): the sweep alerts, and callbacks are just answered with 200. `true`: the callback alerts in real time, and the sweep only steps in for failures older than 10 minutes that the callback did not mark.
- **Known limit, measured.** The "already alerted" list lives in n8n workflow static data. Callbacks that land in the same instant each save it, and the last save wins. In our test, 20 failure callbacks at once gave 20 correct alerts, but a sweep 15 minutes later sent a second alert for 19 of them. For a small business sending a few texts an hour this is rare. If you send in bursts, keep `realtime_callbacks: false`, or move the list to a Data Table or Postgres.
- **Webhook security.** Anyone who finds the status callback URL could post fake failures and spam your alerts. Add a Twilio signature check in front: see [voice-webhook-guard](https://github.com/nobsai-hq/voice-webhook-guard).
- **One page of log.** Each sweep reads up to 1,000 messages from the last 3 hours. Plenty for a local business; raise the sweep rate or lower `lookback_minutes` if you send more.
- **Lookup costs money** per number on Twilio. It is optional.
- **Twilio only.** The sweep reads your own Twilio account. Texts sent from GoHighLevel's LC Phone or another provider are not in it, so the sweep does not see them.

## Files

- `workflow.json`: import this into n8n (26 nodes, including a note).
- `logic.js`: the rules (callbacks, sweep, error reasons, Lookup check, demo data), shared by the Code nodes, the tests, and the demo page.
- `build_workflow.py`: rebuilds `workflow.json` from `logic.js`.
- `test_logic.js`: unit tests, including 3,000 random callback orders.
- `test/`: a fake Twilio API, an end to end test against a local n8n, and a headless Chrome test of the demo page.
- `TESTING.md`: how to test, the results, and what was not tested.
- `src/`: the Cloudflare Worker for the demo page.
- `LICENSE`: MIT. Free to use and change.

More free templates: [missed-call text-back](https://github.com/nobsai-hq/missed-call-text-back), [owner alert and follow-up cutoff](https://github.com/nobsai-hq/owner-alert-cutoff), [end of call to CRM](https://github.com/nobsai-hq/end-of-call-to-crm), [no double booking](https://github.com/nobsai-hq/no-double-booking), [voice webhook guard](https://github.com/nobsai-hq/voice-webhook-guard), [after-hours router](https://github.com/nobsai-hq/after-hours-router).

## Built by

No BS AI. I bridge the gap between enterprise AI and entrepreneurs.

---

Want it set up on your number? DM SETUP to [@nobsaiHQ](https://x.com/nobsaiHQ) on X
