'use strict';

const $ = id => document.getElementById(id);
const sessionKey = 'httpMonitorSession';
const serverKey = 'httpMonitorServer';
const savedSession = (() => {
  try { return JSON.parse(sessionStorage.getItem(sessionKey)); }
  catch { return null; }
})();
let base = localStorage.getItem(serverKey) || DEFAULT_API_BASE;
let token = savedSession?.base === base ? savedSession.token : null;
let username = token ? savedSession.username : '';
let mode = 'login';
let urls = [];
let editingId = null;
let sessionVersion = 0;
let listVersion = 0;
let detailVersion = 0;

const errors = {
  conflict: 'این نام کاربری قبلاً ثبت شده است.',
  url_limit_reached: 'سقف ۲۰ آدرس برای هر کاربر پر شده است.',
  not_found: 'آدرس مورد نظر پیدا نشد یا متعلق به شما نیست.',
  unauthorized: 'نام کاربری یا گذرواژه نادرست است.',
  invalid_request: 'اطلاعات ارسالی معتبر نیست.',
  unsupported_media_type: 'نوع محتوای درخواست باید JSON باشد.',
  internal_error: 'خطای داخلی سرور رخ داد. دوباره تلاش کنید.'
};
function message(id, text = '', type = '') {
  const element = $(id);
  element.textContent = text;
  element.className = 'message' + (id === 'global-message' ? ' global' : '') + (type ? ' ' + type : '');
  if (id === 'global-message') element.hidden = !text;
}
function make(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function setBusy(button, busy, label) {
  button.disabled = busy;
  button.textContent = label;
}
function utcTime(value) {
  if (!value) return 'هنوز بررسی نشده';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toISOString().slice(0, 19).replace('T', ' ');
}
function validBase(value) {
  const parsed = new URL(value);
  if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('آدرس سرور باید HTTP یا HTTPS و بدون پارامتر یا اطلاعات ورود باشد.');
  }
  return parsed.href.replace(/\/+$/, '');
}
async function api(path, { method = 'GET', body, auth = true } = {}) {
  const version = sessionVersion;
  const headers = { Accept: 'application/json' };
  if (auth && token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    let response;
    try {
      response = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal });
    } catch (error) {
      throw new Error(error.name === 'AbortError' ? 'زمان انتظار پاسخ سرور تمام شد.' : 'ارتباط با سرور برقرار نشد. آدرس سرور، اجرای Mock Server و CORS را بررسی کنید.');
    }
    if (version !== sessionVersion) throw new Error('نشست تغییر کرده است.');
    if (response.status === 401 && auth) {
      endSession('نشست شما معتبر نیست. دوباره وارد شوید.');
      throw new Error('احراز هویت لازم است.');
    }
    let data;
    try { data = await response.json(); }
    catch {
      throw new Error('پاسخ سرور قابل پردازش نیست (HTTP ' + response.status + ').');
    }
    if (version !== sessionVersion) throw new Error('نشست تغییر کرده است.');
    if (!response.ok) {
      throw new Error((errors[data?.code] || data?.message || 'درخواست ناموفق بود.') + ' (HTTP ' + response.status + ')');
    }
    return data;
  } finally { clearTimeout(timeout); }
}
function selectAuthMode(next) {
  mode = next;
  const register = next === 'register';
  $('login-tab').classList.toggle('active', !register);
  $('register-tab').classList.toggle('active', register);
  $('login-tab').setAttribute('aria-pressed', String(!register));
  $('register-tab').setAttribute('aria-pressed', String(register));
  $('auth-title').textContent = register ? 'ایجاد حساب کاربری' : 'ورود به حساب';
  $('auth-submit').textContent = register ? 'ثبت‌نام' : 'ورود';
  $('password').autocomplete = register ? 'new-password' : 'current-password';
  message('auth-message');
}
function showSession() {
  $('auth').hidden = Boolean(token);
  $('dashboard').hidden = !token;
  $('logout').hidden = !token;
  $('account').hidden = !token;
  $('account').textContent = username;
}
function resetDetails() {
  detailVersion++;
  $('statistics').hidden = true;
  $('alerts').replaceChildren();
  setBusy($('load-detail'), false, 'دریافت آمار و هشدارها');
  message('stats-message', 'آدرس و تاریخ را انتخاب کنید.');
  message('alerts-message', 'آدرس را انتخاب کنید.');
}
function endSession(reason = '') {
  sessionVersion++;
  listVersion++;
  token = null;
  username = '';
  sessionStorage.removeItem(sessionKey);
  urls = [];
  renderUrls(false);
  $('refresh').disabled = false;
  $('refresh').textContent = '↻ دریافت مجدد';
  $('save-url').disabled = false;
  $('cancel-edit').disabled = false;
  $('auth-form').reset();
  $('url-editor').hidden = true;
  editingId = null;
  message('list-message');
  message('mutation-message');
  message('editor-message');
  resetDetails();
  selectAuthMode('login');
  showSession();
  message('global-message', reason, reason ? 'error' : '');
}
$('settings-toggle').addEventListener('click', () => {
  $('settings').hidden = !$('settings').hidden;
  $('server').value = base;
  message('settings-message');
});
$('settings-form').addEventListener('submit', event => {
  event.preventDefault();
  try {
    const next = validBase($('server').value.trim());
    if (next !== base) {
      endSession();
      base = next;
      localStorage.setItem(serverKey, base);
    }
    message('settings-message', 'آدرس سرور ذخیره شد.', 'success');
  } catch (error) { message('settings-message', error.message, 'error'); }
});
$('login-tab').addEventListener('click', () => selectAuthMode('login'));
$('register-tab').addEventListener('click', () => selectAuthMode('register'));
$('logout').addEventListener('click', () => endSession());

$('auth-form').addEventListener('submit', async event => {
  event.preventDefault();
  const name = $('username').value;
  const password = $('password').value;
  if (!/^[a-zA-Z0-9_]{3,32}$/.test(name) || [...password].length < 8 || [...password].length > 64) {
    message('auth-message', 'نام کاربری یا گذرواژه با محدودیت‌های فرم مطابقت ندارد.', 'error');
    return;
  }
  const register = mode === 'register';
  const version = sessionVersion;
  setBusy($('auth-submit'), true, 'در حال ارسال...');
  $('login-tab').disabled = $('register-tab').disabled = true;
  message('auth-message', 'در حال ارتباط با سرور...', 'loading');
  try {
    const data = await api(register ? '/users' : '/login', {method:'POST', body:{username:name,password}, auth:false});
    if (register) {
      selectAuthMode('login');
      $('password').value = '';
      message('auth-message', 'ثبت‌نام موفق بود. نام کاربری ثبت‌شده: ' + data.username + ' (شناسه: ' + data.id + ')', 'success');
    } else {
      if (typeof data.access_token !== 'string' || !data.access_token) throw new Error('توکن معتبر در پاسخ وجود ندارد.');
      token = data.access_token;
      username = name;
      sessionStorage.setItem(sessionKey, JSON.stringify({token, username, base}));
      $('password').value = '';
      message('auth-message');
      message('global-message');
      showSession();
      await refreshUrls();
    }
  } catch (error) {
    if (version === sessionVersion) message('auth-message', error.message, 'error');
  } finally {
    setBusy($('auth-submit'), false, mode === 'register' ? 'ثبت‌نام' : 'ورود');
    $('login-tab').disabled = $('register-tab').disabled = false;
  }
});

const statusLabels = {up:'در دسترس', down:'خارج از دسترس', pending:'در انتظار بررسی'};
function renderUrls(known = true) {
  const previous = $('selected-url').value;
  $('url-rows').replaceChildren();
  $('selected-url').replaceChildren(new Option('آدرس را انتخاب کنید', ''));
  for (const url of urls) {
    const row = make('tr');
    row.append(make('td', url.url, 'url'));
    const status = make('td');
    status.append(make('span', statusLabels[url.status] || url.status, 'pill ' + (statusLabels[url.status] ? url.status : 'pending')));
    row.append(status,make('td', url.interval_seconds + ' ثانیه'),make('td', url.failure_threshold, 'num'),
      make('td', utcTime(url.last_checked_at), url.last_checked_at ? 'ltr' : ''),
      make('td', url.last_status_code ?? '—', 'num'),make('td', url.consecutive_failures, 'num'));
    const actions = make('td', undefined, 'actions');
    const edit = make('button', 'ویرایش', 'secondary');
    const details = make('button', 'جزئیات', 'secondary');
    edit.addEventListener('click', () => openEditor(url));
    details.addEventListener('click', () => {
      $('selected-url').value = String(url.id);
      resetDetails();
      loadDetails();
      $('detail-form').scrollIntoView({behavior:'smooth',block:'center'});
    });
    actions.append(edit, details);
    row.append(actions);
    $('url-rows').append(row);
    $('selected-url').add(new Option(url.url + ' (#' + url.id + ')', String(url.id)));
  }
  if (!urls.length && known) {
    const row = make('tr');
    const cell = make('td', 'هیچ آدرسی ثبت نشده است.');
    cell.colSpan = 8; row.append(cell); $('url-rows').append(row);
  }
  if (urls.some(url => String(url.id) === previous)) $('selected-url').value = previous;
  else if (previous) resetDetails();
  $('total-urls').textContent = known ? urls.length : '—';
  for (const status of ['up','down','pending']) $(status + '-count').textContent = known ? urls.filter(url => url.status === status).length : '—';
  $('quota').textContent = known ? urls.length + ' از ۲۰ آدرس' : '';
  $('add-toggle').disabled = known && urls.length >= 20;
}
async function refreshUrls() {
  const version = sessionVersion;
  const request = ++listVersion;
  setBusy($('refresh'), true, 'در حال دریافت...');
  message('list-message','در حال دریافت آدرس‌ها...', 'loading');
  try {
    const result = await api('/urls');
    if (version !== sessionVersion || request !== listVersion) return;
    if (!Array.isArray(result)) throw new Error('ساختار فهرست دریافتی نامعتبر است.');
    urls = result;
    renderUrls();
    message('list-message');
  } catch (error) {
    if (version === sessionVersion && request === listVersion) message('list-message', error.message, 'error');
  } finally {
    if (version === sessionVersion && request === listVersion) setBusy($('refresh'), false, '↻ دریافت مجدد');
  }
}
$('refresh').addEventListener('click', refreshUrls);
function openEditor(url = null) {
  if ($('save-url').disabled) return;
  editingId = url?.id ?? null;
  $('url-editor').hidden = false;
  $('editor-title').textContent = url ? 'ویرایش تنظیمات پایش' : 'ثبت آدرس جدید';
  $('url-input').value = url?.url ?? '';
  $('url-input').disabled = Boolean(url);
  $('interval').value = url?.interval_seconds ?? 30;
  $('threshold').value = url?.failure_threshold ?? 3;
  $('save-url').textContent = url ? 'ذخیره تغییرات' : 'ثبت آدرس';
  message('editor-message');
  $('url-editor').scrollIntoView({behavior:'smooth',block:'center'});
  (url ? $('interval') : $('url-input')).focus({preventScroll:true});
}
$('add-toggle').addEventListener('click', () => openEditor());
$('cancel-edit').addEventListener('click', () => { $('url-editor').hidden = true; editingId = null; });
$('url-form').addEventListener('submit', async event => {
  event.preventDefault();
  const id = editingId;
  const url = $('url-input').value.trim();
  const interval_seconds = $('interval').valueAsNumber;
  const failure_threshold = $('threshold').valueAsNumber;
  const validNumber = (n,min,max) => Number.isInteger(n) && n >= min && n <= max;
  let validUrl = false;
  try { validUrl = /^https?:\/\//.test(url) && url.length <= 2048 && Boolean(new URL(url).hostname); }
  catch { /* Invalid absolute URL. */ }
  if ((id === null && !validUrl) || !validNumber(interval_seconds,30,300) || !validNumber(failure_threshold,0,100)) {
    message('editor-message', 'آدرس یا مقادیر عددی معتبر نیستند.', 'error'); return;
  }
  if (id === null && urls.length >= 20) { message('editor-message', errors.url_limit_reached, 'error'); return; }
  const version = sessionVersion;
  setBusy($('save-url'), true, 'در حال ذخیره...');
  $('cancel-edit').disabled = $('add-toggle').disabled = true;
  message('editor-message','در حال ارسال اطلاعات...', 'loading');
  try {
    const body = {interval_seconds, failure_threshold};
    if (id === null) body.url = url;
    const result = await api(id === null ? '/urls' : '/urls/' + encodeURIComponent(id), {method:id === null ? 'POST' : 'PATCH',body});
    listVersion++; // Ignore a list request started before the mutation completed.
    $('refresh').disabled = false;
    $('refresh').textContent = '↻ دریافت مجدد';
    const index = urls.findIndex(item => item.id === result.id);
    if (index < 0) urls.push(result); else urls[index] = result;
    renderUrls();
    $('url-editor').hidden = true;
    editingId = null;
    message('mutation-message', (id === null ? 'آدرس ثبت شد: ' : 'تنظیمات ویرایش شد: ') + result.url + ' | بازه: ' + result.interval_seconds + ' ثانیه | آستانه: ' + result.failure_threshold, 'success');
    message('list-message');
  } catch (error) {
    if (version === sessionVersion) message('editor-message', error.message, 'error');
  } finally {
    if (version === sessionVersion) {
      setBusy($('save-url'), false, id === null ? 'ثبت آدرس' : 'ذخیره تغییرات');
      $('cancel-edit').disabled = false;
      $('add-toggle').disabled = urls.length >= 20;
    }
  }
});
function displayStats(data) {
  const {total_checks:total,successful_checks:ok,failed_checks:bad} = data;
  $('stats-date').textContent = 'روز دریافتی از سرور: ' + data.date + ' (UTC)';
  $('checks-total').textContent = total;
  $('checks-ok').textContent = ok;
  $('checks-bad').textContent = bad;
  const percent = total ? (ok / total * 100) : 0;
  $('success-bar').style.width = percent + '%';
  $('failure-bar').style.width = (total ? bad / total * 100 : 0) + '%';
  $('chart').setAttribute('aria-label', 'موفق: ' + ok + '، ناموفق: ' + bad);
  $('chart-label').textContent = total ? 'موفق: ' + percent.toFixed(1) + '٪ | ناموفق: ' + (bad/total*100).toFixed(1) + '٪' : 'داده‌ای برای رسم نمودار وجود ندارد.';
  $('statistics').hidden = false;
  message('stats-message', total ? '' : 'در این روز هیچ بررسی‌ای انجام نشده است.');
}
function displayAlerts(data) {
  $('alerts').replaceChildren();
  message('alerts-message',data.length ? '' : 'برای این آدرس هیچ هشداری ثبت نشده است.');
  for (const alert of data) {
    const row = make('article',undefined,'alert-row');
    row.append(make('strong','هشدار #' + alert.id),
      make('span','تعداد خطا: ' + alert.failure_count + ' | آستانه هنگام هشدار: ' + alert.failure_threshold));
    const time = make('time',utcTime(alert.created_at) + ' UTC');
    time.dateTime = alert.created_at;
    row.append(time); $('alerts').append(row);
  }
}
async function loadDetails() {
  const id = $('selected-url').value;
  const date = $('date').value;
  if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !$('date').checkValidity()) {
    message('stats-message','آدرس و یک تاریخ معتبر انتخاب کنید.','error'); return;
  }
  const request = ++detailVersion;
  const version = sessionVersion;
  const current = () => version === sessionVersion && request === detailVersion;
  $('statistics').hidden = true;
  $('alerts').replaceChildren();
  setBusy($('load-detail'),true,'در حال دریافت...');
  message('stats-message','در حال دریافت آمار...','loading');
  message('alerts-message','در حال دریافت هشدارها...','loading');
  const path = '/urls/' + encodeURIComponent(id);
  await Promise.all([
    api(path + '/statistics?date=' + encodeURIComponent(date)).then(data => {if(current()) displayStats(data);}).catch(error => {if(current()) message('stats-message',error.message,'error');}),
    api(path + '/alerts').then(data => {if(current()) displayAlerts(data);}).catch(error => {if(current()) message('alerts-message',error.message,'error');})
  ]);
  if (current()) setBusy($('load-detail'),false,'دریافت آمار و هشدارها');
}
$('detail-form').addEventListener('submit',event => {event.preventDefault();return loadDetails();});
$('selected-url').addEventListener('change', () => {resetDetails();if ($('selected-url').value) loadDetails();});
$('date').addEventListener('change', () => {resetDetails();if ($('selected-url').value && $('date').value) loadDetails();});
$('date').value = new Date().toISOString().slice(0,10);
showSession();
if (token) refreshUrls();
