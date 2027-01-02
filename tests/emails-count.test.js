// The Emails page: counts everyone (not just the first 1,000), counts today, and remembers when Stefan last looked.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
let pw = null; try { pw = require('playwright-core'); } catch (e) {}
const ROOT = path.join(__dirname, '..'), CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome', SKIP = pw && fs.existsSync(CHROME) ? {} : { skip: 'no browser' };
// Like the real one: at most 1,000 rows an answer, and nothing is sent until someone waits for it.
const FAKE = `window.__sent=[];window.supabase={createClient:()=>{
  const now=Date.now(),all=Array.from({length:2078},(_,i)=>({email:'p'+i+'@example.org',name:'P'+i,first_seen:new Date(now-(i<26?i*1000:864e5*2+i*36e5)).toISOString(),sources:['Account'],confirmed:true,unsubscribed:false}));
  const rpc=n=>{let a=0,b=999;const q={order:()=>q,range:(x,y)=>{a=x;b=Math.min(y,x+999);return q},then:(y,z)=>{window.__sent.push(n);return Promise.resolve({data:n==='is_coach'?true:n==='admin_email_list'?all.slice(a,b+1):n==='admin_emails_seen'?window.__seen:null,error:null}).then(y,z)}};return q};
  const s={access_token:'t',user:{id:'c',email:'coach@example.org'}};const from=()=>{const a={};for(const k of ['select','eq','order','limit','in','gte','is'])a[k]=()=>a;a.maybeSingle=a.single=()=>Promise.resolve({data:{role:'coach'},error:null});a.then=(y,n)=>Promise.resolve({data:[],error:null}).then(y,n);return a};
  return {rpc,from,auth:{getSession:()=>Promise.resolve({data:{session:s}}),getUser:()=>Promise.resolve({data:{user:s.user}}),onAuthStateChange(cb){setTimeout(()=>cb('INITIAL_SESSION',s),0);return{data:{subscription:{unsubscribe(){}}}}},mfa:{getAuthenticatorAssuranceLevel:()=>Promise.resolve({data:{currentLevel:'aal2',nextLevel:'aal2'}}),listFactors:()=>Promise.resolve({data:{totp:[{id:'f',status:'verified'}],all:[]}})}}}}};`;
const T = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
test('everyone is counted, today is counted, and the last look is saved', SKIP, async () => {
  const b = await pw.chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  for (const w of [320, 390]) {
    const p = await (await b.newContext({ viewport: { width: w, height: 844 } })).newPage(), errors = []; p.on('pageerror', e => errors.push(e.message));
    await p.addInitScript(() => { window.__seen = new Date(Date.now() - 10500).toISOString(); });
    await p.route('**/*', r => { const u = new URL(r.request().url()); if (/supabase-js/.test(u.href)) return r.fulfill({ contentType: 'text/javascript', body: FAKE }); if (u.hostname !== 'site.test') return r.abort();
      if (u.pathname.startsWith('/api/')) return r.fulfill({ json: { campaigns: [] } }); let f = path.join(ROOT, u.pathname); if (!path.extname(f)) f += '.html'; return fs.existsSync(f) ? r.fulfill({ body: fs.readFileSync(f), contentType: T[path.extname(f)] || '' }) : r.fulfill({ status: 404, body: '' }); });
    await p.goto('https://site.test/emails'); await p.waitForSelector('.stat');
    const stats = (await p.locator('.stat').allInnerTexts()).map(x => x.replace(/\s+/g, ' ').toLowerCase());
    assert.equal(stats[0], '2,078 total'); const melNow = new Date().toLocaleTimeString('en-GB', { timeZone: 'Australia/Melbourne' }); if (melNow > '00:01') assert.equal(stats[1], '26 today');
    assert.ok((await p.evaluate(() => window.__sent)).includes('admin_mark_emails_seen'), 'the last look is saved');
    assert.match(await p.textContent('[data-f="new"]'), /New\s*11/); await p.click('[data-f="all"]'); assert.match(await p.textContent('[data-f="all"]'), /2078/);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, 'em-' + w + '.png') }); assert.deepEqual(errors, []);
  }
  await b.close();
});
