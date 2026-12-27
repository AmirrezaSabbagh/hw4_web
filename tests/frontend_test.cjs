// Test the real frontend event handlers and Fetch API with a minimal DOM adapter.
// This is NOT a visual/browser test; use browser_test.py for full browser coverage.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
class Element {
  constructor() {
    this.value=''; this.textContent=''; this.children=[]; this.disabled=false;
    this.hidden=false; this.listeners={}; this.style={}; this.attributes={};
    this.classList={toggle(){}};
  }
  get valueAsNumber(){return this.value===''?NaN:Number(this.value);}
  addEventListener(event, callback){this.listeners[event]=callback;}
  async trigger(event){return this.listeners[event]?.({preventDefault(){}});}
  append(...children){this.children.push(...children);}
  replaceChildren(...children){this.children=children;}
  add(child){this.children.push(child);}
  setAttribute(name,val){this.attributes[name]=val;}
  checkValidity(){return true;}
  reset(){}
  scrollIntoView(){}
  focus(){}
}
class Storage {
  constructor(){this.data={};}
  getItem(key){return this.data[key]??null;}
  setItem(key,value){this.data[key]=value;}
  removeItem(key){delete this.data[key];}
}
const ids = [...fs.readFileSync('frontend/index.html','utf8').matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
const elements = Object.fromEntries(ids.map(id=>[id,new Element()]));
const el = id=>{assert.ok(elements[id], 'missing DOM ID: '+id);return elements[id];};
const sessionStorage = new Storage();
const calls = [];
const context = vm.createContext({document:{getElementById:el,createElement:()=>new Element()},
  sessionStorage,localStorage:new Storage(),URL,AbortController,setTimeout,clearTimeout,
  Option:class{constructor(text,value){this.textContent=text;this.value=value;}},
  fetch:(url,opts)=>{calls.push({url,...opts});return fetch(url,opts);}});
vm.runInContext(fs.readFileSync('frontend/config.js','utf8')+'\n'+fs.readFileSync('frontend/app.js','utf8'),context);
const fill=(id,value)=>{el(id).value=value;};
const fire=(id,event='click')=>el(id).trigger(event);
(async()=>{
  fill('username','demo_user');fill('password','wrong-pass');
  await fire('auth-form','submit');assert.match(el('auth-message').textContent,/401/);
  await fire('register-tab');fill('password','example-password');
  await fire('auth-form','submit');assert.match(el('auth-message').textContent,/409/);
  fill('username','user_test');await fire('auth-form','submit');
  assert.match(el('auth-message').textContent,/ثبت‌نام موفق/);
  fill('password','example-password');await fire('auth-form','submit');
  assert.equal(el('total-urls').textContent,0);
  await fire('logout');fill('username','demo_user');fill('password','example-password');
  await fire('auth-form','submit');assert.equal(el('total-urls').textContent,3);
  assert.equal(el('down-count').textContent,1);assert.equal(el('up-count').textContent,1);
  fill('date','2026-12-05');fill('selected-url','1');
  await fire('detail-form','submit');
  assert.equal(el('checks-ok').textContent,96);assert.equal(el('checks-bad').textContent,4);
  assert.equal(el('alerts').children.length,1);assert.equal(el('success-bar').style.width,'96%');
  fill('selected-url','2');await fire('detail-form','submit');
  assert.equal(el('checks-total').textContent,0);assert.match(el('alerts-message').textContent,/هیچ هشداری/);
  await fire('add-toggle');fill('url-input','ftp://test.example');fill('interval','30');fill('threshold','3');
  await fire('url-form','submit');assert.match(el('editor-message').textContent,/معتبر نیست/);
  fill('url-input','https://test.example');fill('interval','90');fill('threshold','0');
  await fire('url-form','submit');assert.equal(el('total-urls').textContent,4);
  assert.match(el('mutation-message').textContent,/https:\/\/test.example/);
  const lastRow=el('url-rows').children.at(-1);
  await lastRow.children.at(-1).children[0].trigger('click');
  assert.equal(el('url-input').disabled,true);
  fill('interval','300');fill('threshold','100');
  await fire('url-form','submit');assert.match(el('mutation-message').textContent,/300/);
  const patch=calls.find(c=>c.method==='PATCH');
  assert.deepEqual(JSON.parse(patch.body),{interval_seconds:300,failure_threshold:100});
  await fire('refresh');assert.equal(el('total-urls').textContent,4);
  vm.runInContext("token='invalid'",context);
  await fire('refresh');assert.equal(el('dashboard').hidden,true);
  assert.equal(sessionStorage.getItem('httpMonitorSession'),null);
  assert.match(el('global-message').textContent,/نشست/);
  await fire('settings-toggle');fill('server','http://localhost:49999');
  await fire('settings-form','submit');fill('username','demo_user');fill('password','example-password');
  await fire('auth-form','submit');assert.match(el('auth-message').textContent,/ارتباط با سرور برقرار نشد/);
  assert.ok(calls.some(c=>c.url.includes('/statistics?date=2026-12-05') && c.headers.Authorization.startsWith('Bearer ')));
  console.log('PASS: frontend handlers with real HTTP Fetch, authentication, list, chart, alerts, validation, mutations, refresh, 401 and network failure.');
})().catch(err=>{console.error(err);process.exitCode=1;});
