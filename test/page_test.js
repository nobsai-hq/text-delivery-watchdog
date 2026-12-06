// Click through the demo page in headless Chrome and check each answer.
// Needs: npm i --no-save puppeteer-core, and Chrome at CHROME (default /usr/bin/google-chrome).
// Run: node test/page_test.js [url]   (default: the local page built from src/page.html + logic.js)
const fs = require('fs'), path = require('path');
const puppeteer = require('puppeteer-core');
const root = path.join(__dirname, '..');
let url = process.argv[2];
if (!url) {
  const html = fs.readFileSync(path.join(root, 'src/page.html'), 'utf8').replace('/*LOGIC*/', fs.readFileSync(path.join(root, 'logic.js'), 'utf8'));
  fs.writeFileSync('/tmp/tdw-page.html', html); url = 'file:///tmp/tdw-page.html';
}
(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const errors = [], requests = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('request', r => requests.push(r.url()));
  const resp = await page.goto(url, { waitUntil: 'networkidle0' });
  const startCount = requests.length;
  let pass = 0, fail = 0;
  const ok = (c, n, x) => { if (c) { pass++; console.log('ok   ' + n); } else { fail++; console.log('FAIL ' + n + (x !== undefined ? ' ' + JSON.stringify(x).slice(0, 400) : '')); } };
  const txt = sel => page.$eval(sel, e => e.textContent);
  if (resp) ok(resp.status() === 200 || url.startsWith('file:'), 'page loads (HTTP ' + resp.status() + ')');
  const rows = await page.$$eval('#log tr', r => r.length);
  ok(rows === 11, 'log table shows 10 fake texts plus a header', rows);
  ok((await txt('#log')).includes('landline'), 'log shows the landline that "sent" but failed');
  await page.click('#sweepBtn');
  let n = await page.$$eval('#sweepOut .alert', a => a.length);
  ok(n === 6, 'sweep: 6 alerts (5 failed, 1 unconfirmed)', n);
  ok((await txt('#headline')).includes('2 texts failed for the same reason'), 'sweep: A2P headline');
  ok((await txt('#sweepOut')).includes('Call them back'), 'sweep: alerts say call them back');
  ok((await txt('#counts')).includes('1 delivered, 5 failed'), 'sweep: counts', await txt('#counts'));
  await page.click('#sweepAgain');
  ok((await txt('#sweepOut')).includes('No new alerts'), 'sweep again: no repeat alerts');
  await page.click('#unconf'); await page.click('#sweepBtn');
  n = await page.$$eval('#sweepOut .alert', a => a.length);
  ok(n === 5, 'unconfirmed warnings off: 5 alerts', n);
  for (const s of ['queued', 'sent', 'delivered']) await page.click(`[data-cb="${s}"]`);
  ok((await page.$$eval('#cbAlert .alert', a => a.length)) === 0, 'callbacks: queued, sent, delivered give no alert');
  await page.click('[data-cb="reset"]');
  await page.click('[data-cb="sent"]'); await page.click('[data-cb="undelivered:30006"]');
  ok((await txt('#cbAlert')).includes('landline'), 'callbacks: undelivered 30006 alerts as landline');
  await page.click('[data-cb="undelivered:30006"]'); await page.click('[data-cb="sent"]');
  const lg = await txt('#cbLog');
  ok(lg.includes('already alerted, no second alert') && lg.trim().split('\n').pop().includes('not final yet, ignored'), 'callbacks: repeat and late "sent" do not alert again', lg);
  ok((await txt('#alertJson')).includes('"kind": "landline"'), 'alert JSON panel shows the payload');
  await page.click('[data-num="+15550100122"]');
  ok((await txt('#preOut')).startsWith('DO NOT TEXT'), 'precheck: landline, do not text');
  await page.click('[data-num="+15550100111"]');
  ok((await txt('#preOut')).startsWith('TEXT'), 'precheck: mobile, text');
  await page.click('[data-num="+15550100116"]');
  ok((await txt('#preOut')).startsWith('MAYBE'), 'precheck: fixed VoIP, maybe');
  await page.click('[data-num="+1234"]');
  ok((await txt('#preOut')).includes('Not a valid'), 'precheck: bad number');
  ok((await txt('#codeOut')).includes('A2P 10DLC'), 'error code panel: 30034 explained');
  await page.select('#code', '30006');
  ok((await txt('#codeOut')).includes('landline'), 'error code panel: 30006 explained');
  const body = await page.content();
  ok(!/\u2014/.test(body), 'no em dash on the page');
  ok((await page.$$('form')).length === 0, 'no forms');
  ok((await txt('#cta')).includes('DM SETUP to @nobsaiHQ on X'), 'CTA present');
  ok(body.includes('github.com/nobsai-hq/text-delivery-watchdog'), 'repo link present');
  ok(requests.length === startCount, 'no network requests after load', requests.slice(startCount));
  ok(errors.length === 0, 'no script errors', errors);
  await browser.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
