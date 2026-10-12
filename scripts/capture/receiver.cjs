// Screenshot receiver for visual checks (development only).
//
//   node scripts/capture/receiver.cjs
//
// Then, in the game's page (browser console, or an automation tool):
//
//   (0, eval)(await (await fetch('http://localhost:5199/helper.js')).text());
//   await shot('suburb', -100, -640, 45);   // the game canvas
//   await uiShot('hud');                    // canvas plus the interface, at 2x
//
// Images land in recordings/shots/<name>.png (recordings/ is not in git).
const http = require('http'), fs = require('fs'), path = require('path');
const dir = path.join(__dirname, '..', '..', 'recordings', 'shots');
fs.mkdirSync(dir, { recursive: true });
http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') { res.setHeader('Access-Control-Allow-Headers', '*'); res.end(); return; }
  if (req.method === 'GET') {
    // GET /helper.js is the page helper; GET /<name>.png returns an earlier capture (for before-and-after sheets).
    const png = /^\/([\w-]+)\.png$/.exec(req.url);
    if (png && fs.existsSync(path.join(dir, png[1] + '.png'))) { res.setHeader('Content-Type', 'image/png'); res.end(fs.readFileSync(path.join(dir, png[1] + '.png'))); return; }
    res.setHeader('Content-Type', 'text/javascript');
    res.end(fs.readFileSync(path.join(__dirname, 'helper.js')));
    return;
  }
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString();
    const name = (new URL(req.url, 'http://x').searchParams.get('name') || 'shot').replace(/[^\w-]/g, '');
    fs.writeFileSync(path.join(dir, name + '.png'), Buffer.from(body.split(',')[1], 'base64'));
    res.end('ok');
  });
}).listen(5199, '127.0.0.1', () => console.log('listening on http://localhost:5199, writing to ' + dir));
