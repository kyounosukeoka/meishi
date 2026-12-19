'use strict';

const visitApp = (() => {
 const planForm = $('visitPlanForm');
 const dayMemoButton = $('openVisitDayMemo');
 const dayMemoForm = $('visitDayMemoForm');
 const dayMemoText = $('visitDayMemoText');
 const dayMemoStatus = $('visitDayMemoStatus');
 const dayMemos = new Map();
 const dayMemoDrafts = new Map();
 const afterForm = $('visitAfterForm');
 const afterSaveStatus = $('visitAfterSaveStatus');
 const afterDrafts = new Map();
 const overviewDrafts = new Map();
 const simpleDrafts = new Map();
 const simpleModeKey = 'meishi:' + location.pathname.replace(/index\.html$/,'') + ':simple-visit-mode';
 let simpleMode = localStorage.getItem(simpleModeKey) === '1';
 let bulkOverviewTimer;
 const liveMemo = $('visitLiveMemoText');
 const savedMemo = $('visitSavedMemo');
 const savedMemoText = $('visitSavedMemoText');
 const memoDrafts = new Map();
 const defaultChecks = ['担当者不在','使用度聞き取り','カウンター用紙回収','見積書お渡し'];
 const checksKey = 'meishi:' + location.pathname.replace(/index\.html$/,'') + ':visit-checklist';
 const checkOptions = $('visitCheckOptions');
 const checkSettingsList = $('visitCheckSettingsList');
 const checkName = $('visitCheckName');
 const checkStatus = $('visitCheckSettingsStatus');
 const destinationInput = $('visitDestinationInput');
 const destinationSettings = $('visitDestinationSettings');
 const planContact = $('visitPlanContact');
 const addressStatus = $('visitCardPlanPosition');
 const planKeys = ['date', 'time', 'company', 'person', 'place', 'purpose'];
 const visitContextKeys = ['visitor','visitorRole','intentOwner'];
 const planFieldKeys = [...planKeys,'visitOrder',...visitContextKeys];
 const afterKeys = ['note','result'];
 const legacyAfterKeys = ['note', 'followUpDate', 'followUpTask'];
 const followUpContainer = $('visitFollowUps');
 const actualKeys = ['startedAt', 'endedAt'];
 const dateFormat = /^\d{4}-\d{2}-\d{2}$/u;
 const timeFormat = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;
 const displayTime = new Intl.DateTimeFormat('ja-JP', {timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
 let lunches = [];
 let lunchDraft;
 let visits = [];
 let day = '';
 let lastToday = '';
 let activeId = '';
 let planId = '';
 let planVersion = '';
 let planUnplanned = false;
 let planCardId = '';
 let addressLookup = null;
 let autoPointText = '';
 let afterVersion = '';
 let visitChanges = 0;
 let linkedIds = new Set();
 let linkedCompanyId = '';
 let busy = false;
 let session = 0;
 let timer;
 let writeQueue = Promise.resolve();
 const locating = new Set();
 const locatingParking = new Set();

 const today = () => visitCsv.asLocalInput(new Date()).slice(0, 10);
 const readFields = (form, names) => Object.fromEntries(names.map(key => [key, form.elements.namedItem(key).value.trim()]));
 const fillFields = (form, names, values) => {
  for (const key of names) form.elements.namedItem(key).value = values[key] || '';
 };
 const scheduledAt = visit => Date.parse(visitCsv.timestamp(visit.time, visit.date));
 const lookup = id => visits.find(visit => visit.id === id);
 const dayMemoId = date => 'day-memo:' + date;
 const isDayMemo = record => record?.kind === 'dayMemo';
 const visitStage = visitCsv.stage;
 const fold = value => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
 const showSchedule = visit => visit.date + ' ' + visitCsv.scheduleLabel(visit);
 const reportText = $('visitReportText');
 const customers = visitWorkflow.customerImport(scheduleCustomers);
 const radar = visitRadar.create({
  todayVisits:() => visits.filter(visit => visit.date === today()),
  openVisit:openRecord,redraw:renderHub,locate:currentLocation,active:screen => currentScreen === screen,
 });

 function focusVisit(dayVisits, now) {
  const inProgress = dayVisits.find(visit => visitStage(visit) === '訪問中');
  if (inProgress) return inProgress;
  const upcoming = dayVisits.filter(visit => visitStage(visit) === '予定');
  return upcoming.findLast(visit => scheduledAt(visit) <= now) || upcoming[0];
 }

 let routeMap, routeLibrary, routeGeneration = 0;
 let mapPosition = null, positionMarker = null, locatingSession = null;
 function drawMapPosition() {
  if (!routeMap || !mapPosition) return;
  const coords = [mapPosition.latitude,mapPosition.longitude];
  if (positionMarker) positionMarker.setLatLng(coords);
  else positionMarker = window.L.circleMarker(coords,{radius:8,color:'#fff',weight:3,fillColor:'#1674d1',fillOpacity:1})
   .addTo(routeMap).bindTooltip('現在地',{permanent:true,direction:'top'});
 }
 async function updateMapPosition() {
  const token = session;
  if (locatingSession === token || currentScreen === 'locked') return;
  locatingSession = token;
  const position = await currentLocation();
  if (token !== session) return;
  locatingSession = null;
  if (currentScreen === 'locked') return;
  if (!position) {
   $('mapLocationStatus').textContent = mapPosition ? '現在地を更新できませんでした。前回の取得位置を表示しています。' : '現在地を取得できませんでした。端末の位置情報の許可を確認してください。';
   return;
  }
  mapPosition = position;
  radar.setCurrentPosition(position);
  $('mapLocationStatus').textContent = '現在地の取得時刻 ' + visitCsv.asLocalInput(position.timestamp).slice(11,16);
  if (routeMap) drawMapPosition();
  else if (currentScreen === 'visits' && !$('visitRoute').hidden) renderRoute();
 }
 function clearRoute() {
  positionMarker = null;
  routeGeneration++;
  routeMap?.remove();
  routeMap = null;
  $('routeStops').replaceChildren();
  $('routeStatus').textContent = '';
 }
 function loadRouteLibrary() {
  if (!routeLibrary) {
   const base = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/';
   const style = document.createElement('link');
   style.rel = 'stylesheet'; style.href = base + 'leaflet.css';
   const script = document.createElement('script');
   script.src = base + 'leaflet.js';
   const loaded = element => new Promise((resolve,reject) => {
    element.onload = resolve; element.onerror = reject; document.head.append(element);
   });
   routeLibrary = Promise.all([loaded(style),loaded(script)]).catch(error => {
    style.remove(); script.remove(); routeLibrary = null; throw error;
   });
  }
  return routeLibrary;
 }
 async function renderRoute() {
  clearRoute();
  if ($('visitRoute').hidden) return;
  const generation = routeGeneration;
  const stops = visits.filter(v => v.startedAt && visitStage(v) !== '中止' &&
   visitCsv.asLocalInput(v.startedAt).slice(0,10) === day)
   .sort((a,b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  const planned = visits.filter(v => v.date === day && visitStage(v) === '予定')
   .sort(visitCsv.compareSchedule);
  const entries = stops.concat(planned);
  const points = entries.map(v => v.startedAt ? v.location || v.destination : v.destination);
  const status = $('routeStatus');
  const ends = radar.routeEndpoints();
  const hasMap = Boolean(mapPosition || ends.start || ends.goal || points.some(Boolean));
  $('routeMap').hidden = !hasMap;
  const labels = entries.map((v,i) => {
   const when = v.startedAt ? visitCsv.asLocalInput(v.startedAt).slice(11,16) : visitCsv.scheduleLabel(v);
   const label = [v.startedAt ? stageLabel(v) : '未訪問', when, v.company].filter(Boolean).join('　') +
    (v.location ? '' : v.destination ? '（登録地点）' : '（位置未記録）');
   $('routeStops').append(node('li',label));
   return label;
  });
  status.textContent = entries.length ? '数字は訪問を開始した順番です。' : 'この日の訪問先はありません。';
  if (!ends.start || !ends.goal) status.textContent += ' 未設定のスタート・ゴールは設定画面で登録できます。';
  if (!hasMap) return;
  try {
   await loadRouteLibrary();
   if (generation !== routeGeneration) return;
   const L = window.L;
   routeMap = L.map('routeMap');
   L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
    maxZoom:19, attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
   }).addTo(routeMap).on('tileerror',() => {if(generation === routeGeneration) status.textContent='背景地図を読み込めませんでした。';});
   const coords = points.map(p => p && L.latLng(p.latitude,p.longitude));
   const toLatLng = p => p && L.latLng(p.latitude,p.longitude);
   const start = toLatLng(ends.start), goal = toLatLng(ends.goal);
   routeMap.fitBounds(L.latLngBounds([...coords,start,goal,toLatLng(mapPosition)].filter(Boolean)),{padding:[24,24],maxZoom:16});
   drawMapPosition();
   const endpoint = (point,title) => L.marker(point,{title,icon:L.divIcon({
    className:'route-number route-endpoint',html:title,iconSize:[title.length*13+8,24]})
   }).addTo(routeMap).bindPopup(node('span',title));
   if (start && goal && start.equals(goal)) endpoint(start,'発・着');
   else {
    if (start) endpoint(start,'発');
    if (goal) endpoint(goal,'着');
   }
   const last = coords[stops.length-1];
   if (last && goal && !last.equals(goal)) {
    L.polyline([last,goal],{color:'#435835',dashArray:'5 7',weight:3}).addTo(routeMap)
     .bindPopup(node('span','設定したゴールまで'));
   }
   coords.forEach((p,i) => {
    if (!p) return;
    const prev = i < stops.length && (i === 0 ? start : coords[i-1]);
    if (prev && !prev.equals(p)) {
     L.polyline([prev,p],{color:'#244b68',weight:4}).addTo(routeMap);
    }
    L.marker(p,{title:labels[i],icon:L.divIcon({className:i < stops.length ? 'route-number' : 'route-number route-planned',html:i < stops.length ? String(i+1) : '未',iconSize:[26,26]})})
     .addTo(routeMap).bindPopup(node('span',labels[i]));
   });
  } catch {if (generation === routeGeneration) status.textContent='地図を読み込めませんでした。通信状態を確認してください。';}
 }
 function closeRoute() {
  $('visitRoute').hidden = true;
  $('showRoute').setAttribute('aria-expanded','false');
  clearRoute();
 }
 function closeFinished() {
  $('finishedPanel').hidden = true;
  $('showFinished').setAttribute('aria-expanded','false');
 }
 $('showRoute').onclick = () => {
  const panel = $('visitRoute');
  const opening = panel.hidden;
  if (opening) closeFinished();
  else clearRoute();
  panel.hidden = !opening;
  $('showRoute').setAttribute('aria-expanded',String(opening));
  if (opening) renderRoute();
 };
 function closeLunch() {
  lunchDraft = null;
  $('lunchForm').reset();
  $('lunchForm').hidden = true;
 }
 function drawLunches() {
  if (lunchDraft && lunchDraft.date !== day) closeLunch();
  const list = $('lunchList'); list.replaceChildren();
  for (const lunch of lunches.filter(item => item.date === day).sort((a,b)=>a.recordedAt.localeCompare(b.recordedAt))) {
   const row = node('div',''); row.className = 'panel';
   const lunchLabel = '昼食　' + (lunch.shop || '店名未入力') +
    (lunch.amount === null ? '' : '　' + lunch.amount.toLocaleString('ja-JP') + '円');
   row.append(node('strong',lunchLabel));
   if (lunch.location) {
    const link = node('a','地図');
    link.href = mapSearch + encodeURIComponent(lunch.location.latitude + ',' + lunch.location.longitude);
    link.target = '_blank'; link.rel = 'noopener'; row.append(link);
   }
   const remove = node('button','削除'); remove.type = 'button';
   remove.onclick = async () => {
    if (!confirm((lunch.shop || 'この') + '昼食記録を削除しますか？')) return;
    try { await updateVisit(lunch.id,lunch.version,old => old?.kind === 'lunch' ? null : undefined); drawLunches(); }
    catch (error) { message(error.message); }
   };
   row.append(remove); list.append(row);
  }
 }
 $('addLunch').onclick = () => {
  if (lunchDraft) { $('lunchShop').focus(); return; }
  const draft = {date:day,recordedAt:new Date().toISOString(),position:currentLocation()};
  lunchDraft = draft;
  $('lunchForm').hidden = false;
  $('lunchPosition').textContent = '現在地を取得しています…';
  draft.position.then(point => {
   if (draft === lunchDraft) $('lunchPosition').textContent = point ? '現在地を取得しました。' : '位置情報なしで記録できます。';
  });
 };
 $('cancelLunch').onclick = closeLunch;
 $('lunchReceipt').oninput = event => {
  const lines = event.target.value.normalize('NFKC').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const named = lines.find(s=>/^(?:店名|店舗名)\s*[:：]/.test(s));
  const shop = named ? named.replace(/^[^:：]+[:：]\s*/,'') : lines.find(s=>!/(領収|レシート|合計|[0-9]{3}|〒)/.test(s));
  const total = lines.map(s=>s.match(/^(?:税込合計|総合計|合計金額|合計|お会計)\s*[:：]?\s*[¥￥]?\s*([\d,]+)/)).find(Boolean);
  if (shop) $('lunchShop').value = shop;
  if (total) $('lunchAmount').value = total[1].replaceAll(',','');
 };
 $('lunchForm').onsubmit = async event => {
  event.preventDefault();
  const draft = lunchDraft, amountText = $('lunchAmount').value.trim(), shop = $('lunchShop').value.trim();
  const amount = amountText === '' ? null : Number(amountText);
  if (!draft || draft.saving || (amount !== null && (!Number.isSafeInteger(amount) || amount < 0))) return;
  draft.saving = true;
  try {
   const location = await draft.position;
   if (draft !== lunchDraft) return;
   if (!location && !shop && amount === null) {
    message('位置情報を取得できなかったため、店名または金額を入力してください。');
    return;
   }
   await updateVisit(crypto.randomUUID(),null,()=>({kind:'lunch',date:draft.date,recordedAt:draft.recordedAt,shop,amount,location}));
   if (draft === lunchDraft) {closeLunch(); drawLunches();}
  } catch(error) {message(error.message)} finally {draft.saving = false;}
 };
 const finishedCards = new Map();
 const finishedWrites = new Set();
 function companyResearchPrompt(company) {
  return '会社名：' + company + '\n\n' +
   '上記の会社について、公式サイトなど信頼できる情報を優先して確認し、主な事業内容と主力製品・サービスを100字程度で要約してください。推測は避け、補足メモに貼り付けられる要約文だけを出力してください。';
 }
 async function copyCompanyPrompt(company, status) {
  try {
   await navigator.clipboard.writeText(companyResearchPrompt(company));
   status.textContent = '社名とGoogle AI用プロンプトをコピーしました。';
  } catch {
   status.textContent = 'コピーできませんでした。端末のクリップボード権限を確認してください。';
  }
 }
 function finishedCard(visit) {
  const card = node('article',''); card.className = 'panel';
  const title = node('h4',''), status = node('small','');
  const company = node('button','');
  company.type = 'button';
  company.className = 'company-prompt';
  company.title = '社名とGoogle AI用プロンプトをコピー';
  company.onclick = () => copyCompanyPrompt(company.dataset.company, status);
  status.setAttribute('role','status');
  title.append(company);
  card.append(title);
  const fields = {};
  for (const [key,caption] of [['result','結果・得たこと'],['note','補足メモ']]) {
   const label = node('label',caption), input = document.createElement('textarea');
   input.rows = 4; label.append(input); card.append(label);
   const field = fields[key] = {input,base:visit[key] || '',dirty:false,running:null};
   input.value = field.base;
   const save = async () => {
    while (field.dirty) {
     const value = input.value;
     status.textContent = '保存中…';
     const saved = await updateVisit(visit.id,null,old => {
      if (!old || visitStage(old) !== '訪問済み') throw new Error('訪問状態が変更されました。');
      if ((old[key] || '') !== field.base && old[key] !== value) throw new Error('他の画面でメモが更新されました。入力内容をコピーして再確認してください。');
      return {...old,[key]:value};
     });
     if (!saved) throw new Error('保存できませんでした。');
     field.base = value;
     field.dirty = input.value !== value;
    }
    if (!Object.values(fields).some(f => f.dirty)) status.textContent = '保存済み';
   };
   input.oninput = () => {
    field.dirty = true;
    if (field.running) return;
    field.running = save().catch(error => {status.textContent = error.message;}).finally(() => {
     finishedWrites.delete(field.running); field.running = null;
    });
    finishedWrites.add(field.running);
   };
   input.onblur = () => {if (field.dirty && !field.running) input.oninput();};
  }
  card.append(status);
  return {card,title,company,status,fields};
 }
 function drawFinished(daily) {
  if ($('finishedPanel').hidden) return;
  const strip = $('finishedStrip');
  const done = daily.filter(v => visitStage(v) === '訪問済み')
   .sort((a,b) => Date.parse(a.startedAt || a.endedAt) - Date.parse(b.startedAt || b.endedAt));
  const ids = new Set(done.map(v => v.id));
  for (const [id,entry] of finishedCards) if (!ids.has(id)) {
   entry.card.remove(); finishedCards.delete(id);
  }
  if (!done.length) {strip.textContent = 'この日に終了した訪問はありません。'; return;}
  if (!strip.firstElementChild) strip.replaceChildren();
  done.forEach((v,index) => {
   const entry = finishedCards.get(v.id) || finishedCard(v);
   finishedCards.set(v.id,entry);
   const time = visitCsv.asLocalInput(v.startedAt).slice(11,16);
   entry.company.dataset.company = v.company || '';
   entry.company.textContent = [time,v.company || '会社名未入力'].filter(Boolean).join('　');
   entry.company.disabled = !v.company;
   for (const [key,field] of Object.entries(entry.fields)) {
    if (!field.dirty && !field.running && field.base !== (v[key] || '')) field.input.value = field.base = v[key] || '';
   }
   if (strip.children[index] !== entry.card) strip.insertBefore(entry.card,strip.children[index] || null);
  });
 }
 $('showFinished').onclick = () => {
  const panel = $('finishedPanel');
  const opening = panel.hidden;
  if (opening) closeRoute();
  panel.hidden = !opening;
  $('showFinished').setAttribute('aria-expanded',String(opening));
  if (opening) drawFinished(visits.filter(v => v.date === day));
 };
 function renderSimpleModeSettings() {
  $('simpleModeToggle').checked = simpleMode;
  $('simpleModeStatus').textContent = simpleMode ?
   '有効です。訪問ページは、日付と「＋訪問」の即時記録画面になります。' :
   '通常の訪問予定・日報・マップ画面を表示します。';
 }

 function queueSimpleSave(visit, companyInput, noteInput, status) {
  let draft = simpleDrafts.get(visit.id);
  if (!draft) {
   draft = {version:visit.version,values:{company:visit.company,note:visit.note}};
   simpleDrafts.set(visit.id,draft);
  }
  draft.values = {company:companyInput.value.trim(),note:noteInput.value};
  draft.error = '';
  status.textContent = '保存中…';
  clearTimeout(draft.timer);
  if (!draft.pending) draft.timer = setTimeout(() => flushSimpleSave(visit.id),350);
 }

 function flushSimpleSave(id) {
  const draft = simpleDrafts.get(id);
  if (!draft) return Promise.resolve(true);
  clearTimeout(draft.timer);
  if (draft.pending) return draft.pending;
  draft.pending = (async () => {
   try {
    while (simpleDrafts.get(id) === draft) {
     const values = draft.values;
     const saved = await updateVisit(id,null,old => old ? {...old,...values} : undefined);
     if (simpleDrafts.get(id) !== draft) return false;
     if (!saved) throw new Error('訪問内容を保存できませんでした。');
     draft.version = lookup(id).version;
     if (draft.values !== values) continue;
     simpleDrafts.delete(id);
     status.textContent = '保存済み';
     return true;
    }
    return false;
   } catch {
    if (simpleDrafts.get(id) === draft) {
     draft.error = '保存できませんでした。再入力せず、少し待ってからもう一度編集してください。';
     status.textContent = draft.error;
    }
    return false;
   } finally {
    draft.pending = null;
   }
  })();
  return draft.pending;
 }

 function simpleVisitCard(visit) {
  const card = document.createElement('article');
  card.className = 'panel simple-visit-card';
  const draft = simpleDrafts.get(visit.id);
  const company = document.createElement('input');
  company.placeholder = '会社名';
  company.value = draft?.values?.company ?? visit.company;
  company.setAttribute('aria-label','会社名');
  const note = document.createElement('textarea');
  note.rows = 4;
  note.placeholder = 'メモ';
  note.value = draft?.values?.note ?? visit.note;
  note.setAttribute('aria-label','メモ');
  const status = node('small',draft?.error || '');
  status.className = 'hint';
  const save = () => queueSimpleSave(visit,company,note,status);
  company.oninput = save;
  note.oninput = save;
  card.append(company,note,status);
  return card;
 }

 function renderSimpleHub() {
  day = today();
  lastToday = day;
  const page = $('visits');
  page.classList.add('simple-mode');
  $('simpleVisitMode').hidden = false;
  $('simpleVisitDate').textContent = day.replaceAll('-','/');
  $('addSimpleVisit').disabled = busy;
  const list = $('simpleVisitList');
  list.replaceChildren();
  const simpleVisits = visits.filter(visit => visit.simple && visit.date === day)
   .sort((left,right) => Date.parse(left.startedAt) - Date.parse(right.startedAt));
  for (const visit of simpleVisits) list.append(simpleVisitCard(visit));
 }

 function renderHub() {
  if (simpleMode) {
   renderSimpleHub();
   return;
  }
  $('visits').classList.remove('simple-mode');
  $('simpleVisitMode').hidden = true;
  const dateNow = today();
  if (!day || day === lastToday) day = dateNow;
  lastToday = dateNow;
  $('visitDay').value = day;
  drawLunches();
  renderDayMemo();
  renderRoute();
  const daily = visits.filter(visit => visit.date === day).sort(visitCsv.compareSchedule);
  drawFinished(daily);
  const openVisits = visits.filter(visit => visit.date !== day && visitStage(visit) === '訪問中');
  const now = Date.now();
  const featured = day === today() ? focusVisit(daily, now) : null;
  const hero = $('visitHero');
  hero.replaceChildren();
  hero.hidden = !featured;
  if (featured) {
   const status = featured.startedAt ? '訪問中' : scheduledAt(featured) <= now ? '訪問予定時刻になりました' : '次の訪問';
   hero.append(node('p', status + ' · ' + visitCsv.scheduleLabel(featured)), node('h3', radar.companyName(featured)));
   const address = visitPlaceLink(featured.place);
   if (address || featured.person) {
    const contact = node('p','');
    if (address) contact.append(address);
    if (featured.person) contact.append((address ? ' · ' : '') + featured.person);
    hero.append(contact);
   }
   hero.append(node('p', companyVisitSummary(featured.company)), node('p', featured.purpose));
   const button = node('button', featured.startedAt ? '訪問記録を開く' : '訪問開始');
   button.type = 'button';
   button.className = 'primary visit-primary';
   button.disabled = busy;
   button.onclick = () => featured.startedAt ? openRecord(featured.id) : recordArrival(featured);
   if (featured.startedAt) {
    hero.append(button);
   } else {
    const actions = node('div', '');
    actions.className = 'visit-start-actions';
    const parking = node('button', '');
    parking.type = 'button';
    parking.className = 'visit-primary';
    renderParkingButton(parking, featured);
    parking.onclick = () => recordArrival(featured, true);
    actions.append(button, parking);
    hero.append(actions);
    if (featured.parkedAt) hero.append(parkingSummary(featured));
   }
  }
  const list = $('visitList');
  list.replaceChildren();
  if (!daily.length) list.append(node('p', day === today() ? '今日の訪問予定はありません。' : 'この日の訪問予定はありません。'));
  const planned = daily.filter(visit => !visit.unplanned);
  const unplanned = daily.filter(visit => visit.unplanned);
  if (planned.length) list.append(visitList(planned, now));
  if (unplanned.length) list.append(node('h3','予定外の訪問'),visitList(unplanned, now));
  if (openVisits.length) {
   list.append(node('h3', 'ほかの日の訪問中の記録'), visitList(openVisits, now, true));
  }
  const report = visitWorkflow.report(day,daily);
  reportText.value = report.text;
  $('copyVisitReport').disabled = !report.text;
  const overviewPrompt = dailyOverviewPrompt(daily);
  $('copyVisitOverviewPrompt').disabled = !overviewPrompt;
  $('visitOverviewPromptStatus').textContent = overviewPrompt ? '当日の訪問先 ' + [...new Set(daily.filter(visit => visitStage(visit) !== '中止' && visit.company.trim()).map(visit => companyKey(visit.company)))].length + '社分' : '訪問先を登録するとプロンプトを作成できます。';
  $('visitReportStatus').textContent = report.count ?
   '訪問済み ' + report.count + '件（予定外 ' + report.unplanned + '件） · 記録に未入力あり ' + report.incomplete + '件' :
   'この日の訪問済みの記録はまだありません。';
  radar.draw();
 }

 function renderDayMemo() {
  if (dayMemoForm.hidden) return;
  const memo = dayMemos.get(day);
  const draft = dayMemoDrafts.get(day);
  const text = draft?.text ?? memo?.text ?? '';
  $('visitDayMemoDate').textContent = '（' + day + '）';
  if (dayMemoText.value !== text) dayMemoText.value = text;
  dayMemoText.readOnly = busy;
  $('saveVisitDayMemo').disabled = busy || !draft;
  dayMemoStatus.textContent = draft?.error || (draft ? '未保存の変更があります。' : memo ? '保存済み' : '');
 }

 dayMemoButton.onclick = () => {
  dayMemoForm.hidden = !dayMemoForm.hidden;
  dayMemoButton.setAttribute('aria-expanded', String(!dayMemoForm.hidden));
  renderDayMemo();
  if (!dayMemoForm.hidden) dayMemoText.focus();
 };
 dayMemoText.oninput = () => {
  const draft = dayMemoDrafts.get(day);
  const memo = dayMemos.get(day);
  if (dayMemoText.value === (memo?.text ?? '')) dayMemoDrafts.delete(day);
  else dayMemoDrafts.set(day,{version:draft?.version ?? memo?.version ?? '',text:dayMemoText.value});
  renderDayMemo();
 };
 dayMemoForm.onsubmit = async event => {
  event.preventDefault();
  const date = day;
  const draft = dayMemoDrafts.get(date);
  if (!draft || busy) return;
  const saved = await runAction(async () => {
   try {
    return await updateVisit(dayMemoId(date), null, old => {
     if ((old?.version ?? '') !== draft.version || (old && !isDayMemo(old))) {
      throw new Error('別の画面でメモが更新されました。入力内容を控えてから、アプリを開き直してください。');
     }
     return {kind:'dayMemo',date,text:draft.text};
    });
   } catch (error) {
    draft.error = error?.message || 'メモを保存できませんでした。';
    return false;
   }
  });
  if (saved) {
   dayMemoDrafts.delete(date);
   renderDayMemo();
  }
 };

 function companyKey(company) {
  return (company || '').normalize('NFKC').trim().replace(/\s+/gu,'').toLowerCase();
 }
 function customerCompanies() {
  const companies = new Map();
  for (const visit of visits) {
   if (visitStage(visit) !== '訪問済み' || !visit.company.trim()) continue;
   const key = companyKey(visit.company);
   const date = visitCsv.asLocalInput(visit.startedAt || visit.endedAt).slice(0,10) || visit.date;
   const existing = companies.get(key);
   if (!existing) companies.set(key,{company:visit.company.trim(),count:1,lastDate:date});
   else {
    existing.count++;
    if (date > existing.lastDate) {
     existing.lastDate = date;
     existing.company = visit.company.trim();
    }
   }
  }
  return [...companies.values()].sort((left,right) => right.lastDate.localeCompare(left.lastDate) ||
   left.company.localeCompare(right.company,'ja'));
 }
 function companyVisitSummary(company) {
  const key = companyKey(company);
  const entry = key && customerCompanies().find(item => companyKey(item.company) === key);
  return entry ? '訪問 ' + entry.count + '回 · 最終訪問日 ' + entry.lastDate : '';
 }
 function dailyOverviewPrompt(entries) {
  const companies = new Map();
  for (const visit of entries) {
   if (visitStage(visit) === '中止' || !visit.company.trim()) continue;
   const key = companyKey(visit.company);
   if (!companies.has(key)) companies.set(key,visit.company.trim());
  }
  if (!companies.size) return '';
  return '以下の各会社について、公式サイトなど信頼できる情報を優先して確認し、主な事業内容と主力製品・サービスを50字程度で要約してください。推測は避け、情報を確認できない会社は必ず「会社名：情報なし」としてください。前置きなしで「会社名：概要」の形式で1行ずつ出力してください。\n\n' + [...companies.values()].join('\n');
 }

 function parseBulkOverviews(text) {
  const entries = new Map();
  for (const rawLine of String(text || '').split(/\r?\n/u)) {
   const line = rawLine.trim().replace(/^(?:[-*•]|\d+[.、)]|・)\s*/u,'');
   const match = line.match(/^(.+?)[：:]\s*(.+)$/u);
   if (!match) continue;
   const company = match[1].trim();
   const overview = match[2].trim();
   if (company && overview) entries.set(companyKey(company),{company,overview});
  }
  return entries;
 }

 function queueBulkOverviewApply() {
  clearTimeout(bulkOverviewTimer);
  bulkOverviewTimer = setTimeout(applyBulkOverviews,400);
 }

 async function applyBulkOverviews() {
  const textarea = $('visitOverviewBulkText');
  const status = $('visitOverviewBulkStatus');
  const source = textarea.value;
  const entries = parseBulkOverviews(source);
  if (!entries.size) {
   status.textContent = source.trim() ? '「会社名：概要」の形式で貼り付けてください。' : '';
   return;
  }
  const date = day;
  let savedTargets = [];
  status.textContent = '各訪問先へ反映・保存中…';
  const saved = await runAction(async () => {
   if (!await flushAfterSaves()) return false;
   const targets = visits.filter(visit => visit.date === date && visitStage(visit) !== '中止' &&
    entries.has(companyKey(visit.company)));
   if (!targets.length) return false;
   for (const visit of targets) {
    const overview = entries.get(companyKey(visit.company)).overview;
    const done = await updateVisit(visit.id,visit.version,old =>
     old && old.date === date ? {...old,companyOverview:overview} : undefined);
    if (!done) return false;
   }
   savedTargets = targets;
   return true;
  });
  if (!saved) {
   status.textContent = '当日の訪問先と一致しないか、保存できませんでした。内容はそのまま残しています。';
   return;
  }
  const matched = new Set(savedTargets.map(visit => companyKey(visit.company)));
  const unmatched = [...entries.values()].filter(entry => !matched.has(companyKey(entry.company)));
  if (textarea.value === source) textarea.value = '';
  status.textContent = savedTargets.length + '件の訪問先に会社概要を反映しました。' +
   (unmatched.length ? ' 一致しない会社：' + unmatched.map(entry => entry.company).join('、') : '');
  renderHub();
 }

 function queueCompanyOverview(visit, textarea, status) {
  let draft = overviewDrafts.get(visit.id);
  if (!draft) {
   draft = {version:visit.version,value:''};
   overviewDrafts.set(visit.id,draft);
  }
  draft.value = textarea.value.trim();
  draft.error = '';
  status.textContent = '保存中…';
  clearTimeout(draft.timer);
  if (!draft.pending) draft.timer = setTimeout(() => flushCompanyOverview(visit.id),350);
 }

 function flushCompanyOverview(id) {
  const draft = overviewDrafts.get(id);
  if (!draft) return Promise.resolve(true);
  clearTimeout(draft.timer);
  if (draft.pending) return draft.pending;
  draft.pending = (async () => {
   try {
    while (overviewDrafts.get(id) === draft) {
     const value = draft.value;
     const saved = await updateVisit(id,draft.version,old => {
      if (!old || old.kind === 'lunch' || isDayMemo(old)) return undefined;
      return {...old,companyOverview:value};
     });
     if (overviewDrafts.get(id) !== draft) return false;
     if (!saved) throw new Error('会社概要を保存できませんでした。');
     draft.version = lookup(id).version;
     if (draft.value !== value) continue;
     overviewDrafts.delete(id);
     return true;
    }
    return false;
   } catch (error) {
    if (overviewDrafts.get(id) === draft) {
     draft.error = '自動保存できませんでした。';
     message(draft.error + (error?.message ? ' ' + error.message : ''));
    }
    return false;
   } finally {
    draft.pending = null;
   }
  })();
  return draft.pending;
 }

 function visitList(entries, now, includeDate = false) {
  const list = node('ul', '');
  list.className = 'visit-list';
  for (const visit of entries) {
   const row = node('li', '');
   row.className = 'visit-list-entry';
   const button = node('button', '');
   button.type = 'button';
   button.disabled = busy;
   const state = visitStage(visit);
   const overdue = state === '予定' && scheduledAt(visit) <= now;
   if (state === '訪問済み') row.classList.add('visit-list-completed');
   else if (state === '中止') row.classList.add('visit-list-cancelled');
   else if (overdue) row.classList.add('visit-list-overdue');

   const nextDeadline = visitCsv.followUps(visit).map(item => item.date).filter(Boolean).sort()[0];
   const label = overdue ? '予定時刻を過ぎています' : stageLabel(visit);
   button.append(node('strong', (includeDate ? showSchedule(visit) : visitCsv.scheduleLabel(visit)) + '　' + radar.companyName(visit)),
    node('small', label + (state === '訪問済み' && nextDeadline ? ' · 対応期限 ' + nextDeadline : '')),
    node('small', companyVisitSummary(visit.company)));
   if (visit.purpose) button.append(node('small', visit.purpose));
   button.onclick = () => openRecord(visit.id);
   row.append(button);
   const overviewBox = document.createElement('details');
   overviewBox.className = 'visit-company-overview-box';
   const overviewSummary = node('summary', visit.companyOverview ? '会社概要を確認・編集' : '会社概要を追加');
   const overview = document.createElement('textarea');
   overview.className = 'visit-company-overview';
   overview.rows = 2;
   overview.placeholder = '会社概要（約50字）を貼り付け';
   overview.setAttribute('aria-label', radar.companyName(visit) + 'の会社概要');
   const draft = overviewDrafts.get(visit.id);
   overview.value = draft?.value ?? visit.companyOverview ?? '';
   overview.readOnly = busy;
   const overviewStatus = node('small', draft?.error || '');
   overviewStatus.className = 'visit-company-overview-status';
   overview.oninput = () => queueCompanyOverview(visit,overview,overviewStatus);
   overviewBox.append(overviewSummary,overview,overviewStatus);
   row.append(overviewBox);
   const address = visitPlaceLink(visit.place);
   if (address) row.append(address);
   list.append(row);
  }
  return list;
 }

 function renderParkingButton(button, visit) {
  const pending = locatingParking.has(visit.id);
  button.textContent = pending ? '駐車位置を取得中…' : visit.parkedAt ? '駐車位置を更新' : '駐車完了';
  button.disabled = busy || pending;
 }

 function locationLink(location) {
  const link = node('a', '地図で見る');
  link.href = mapSearch + encodeURIComponent(location.latitude + ',' + location.longitude);
  return link;
 }

 function parkingSummary(visit) {
  const time = displayTime.format(new Date(visit.parkedAt));
  const line = node('p', '駐車完了　' + time);
  if (visit.parkingLocation) line.append('　', locationLink(visit.parkingLocation));
  else line.append(locatingParking.has(visit.id) ? ' · 位置情報を取得中…' : ' · 位置情報なし');
  return line;
 }

 function renderSummary(visit) {
  const summary = $('visitSummary');
  summary.replaceChildren();
  const statusLabel = visitStage(visit);
  $('visitRecordTitle').textContent = statusLabel === '訪問済み' ? '訪問後の記録' :
   statusLabel === '中止' ? '中止した訪問予定' : statusLabel === '予定' ? '訪問予定' : '訪問中';
  summary.append(node('p', (visit.unplanned ? '予定外　' : '予定　') + showSchedule(visit)), node('h3', radar.companyName(visit)));
  if (visit.person) summary.append(node('p', '担当者　' + visit.person));
  if (visit.visitor) summary.append(node('p', '訪問した人　' + visit.visitor));
  if (visit.visitorRole) summary.append(node('p', '訪問者の役職　' + visit.visitorRole));
  if (visit.intentOwner) summary.append(node('p', '誰の用件か　' + visit.intentOwner));
  const address = visitPlaceLink(visit.place);
  if (address) {
   const placeLine = node('p','訪問場所　');
   placeLine.append(address);
   summary.append(placeLine);
  }
  summary.append(node('p', '訪問目的・用件　' + (visit.purpose || '未入力')));
  if (visit.parkedAt) summary.append(parkingSummary(visit));
  if (visit.startedAt) summary.append(node('p', '開始　' + displayTime.format(new Date(visit.startedAt))));
  if (visit.endedAt) summary.append(node('p', '終了　' + displayTime.format(new Date(visit.endedAt))));
  const status = $('visitStatus');
  if (visit.location) {
   status.textContent = '開始時の位置情報を記録済み';
   status.append('　', locationLink(visit.location));
  } else {
   status.textContent = locating.has(visit.id) ? '開始時の位置情報を取得中…' :
    visit.startedAt ? '開始時刻を記録済み · 位置情報なし' : '';
  }
 }

 function updateRecord() {
  const visit = lookup(activeId);
  if (!visit) return;
  renderSummary(visit);
  const state = visitStage(visit);
  const hasActuals = state === '訪問中' || state === '訪問済み';
  $('editVisitPlan').textContent = hasActuals ? '訪問記録を編集' : '予定を編集';
  $('deleteVisit').textContent = hasActuals ? '訪問記録を削除' : '予定を削除';
  $('cancelVisit').hidden = hasActuals;
  $('cancelVisit').textContent = state === '中止' ? '中止を取り消す' : '訪問を中止';
  $('startVisit').hidden = state !== '予定' || visit.date !== today();
  $('parkVisit').hidden = $('startVisit').hidden;
  renderParkingButton($('parkVisit'), visit);
  $('endVisit').hidden = state !== '訪問中';
  $('resumeVisit').hidden = state !== '訪問済み' || !visit.startedAt;
  for (const id of ['editVisitPlan', 'deleteVisit', 'cancelVisit', 'startVisit', 'endVisit', 'resumeVisit']) $(id).disabled = busy;
  $('visitLiveMemo').hidden = state !== '訪問中';
  liveMemo.readOnly = busy;
  savedMemo.hidden = state !== '訪問済み' || !visit.inVisitNote;
  savedMemoText.textContent = savedMemo.hidden ? '' : visit.inVisitNote;
  $('visitCheckFieldset').disabled = busy;
  afterForm.querySelector('[type="submit"]').disabled = busy;
  afterForm.hidden = state !== '訪問済み';
 }

 function loadMemo(visit) {
  liveMemo.value = memoDrafts.get(visit?.id) ?? visit?.inVisitNote ?? '';
  savedMemo.open = false;
 }

 function configuredChecks() {
  try {
   const saved = localStorage.getItem(checksKey);
   return saved === null ? defaultChecks : visitCsv.checklist(JSON.parse(saved));
  } catch {
   return defaultChecks;
  }
 }

 function renderCheckSettings() {
  const items = configuredChecks();
  checkSettingsList.replaceChildren();
  if (!items.length) checkSettingsList.append(node('li','登録されている項目はありません。'));
  for (const item of items) {
   const row = node('li','');
   const remove = node('button','削除');
   remove.type = 'button';
   remove.setAttribute('aria-label',item + 'を削除');
   remove.onclick = () => saveCheckSettings(configuredChecks().filter(value => value !== item),'削除しました。');
   row.append(node('span',item),remove);
   checkSettingsList.append(row);
  }
 }

 function saveCheckSettings(items, message) {
  try {
   localStorage.setItem(checksKey,JSON.stringify(items));
  } catch {
   checkStatus.textContent = 'チェック項目を保存できませんでした。';
   return false;
  }
  renderCheckSettings();
  checkStatus.textContent = message;
  return true;
 }

 $('visitCheckAdd').onsubmit = event => {
  event.preventDefault();
  const name = checkName.value.trim();
  if (!name) {
   checkStatus.textContent = 'チェック項目名を入力してください。';
   return;
  }
  const items = configuredChecks();
  if (items.some(item => fold(item) === fold(name))) {
   checkStatus.textContent = '同じチェック項目がすでにあります。';
   return;
  }
  if (saveCheckSettings([...items,name],'追加しました。')) checkName.value = '';
 };

 const visitIcons = ['☕️','🅿️','👞'];
 function stageLabel(visit) {
  const stage = visitStage(visit);
  return stage === '訪問済み' ? [stage,...visitIcons.filter(icon => visit.checkedItems?.includes(icon))].join(' ') : stage;
 }
 function renderVisitChecks(selected = []) {
  const current = new Set([...visitIcons,...configuredChecks()]);
  const choices = new Set([...current,...selected]);
  const checked = new Set(selected);
  checkOptions.replaceChildren();
  $('visitCheckFieldset').hidden = !choices.size;
  for (const item of choices) {
   const label = node('label','');
   const input = document.createElement('input');
   input.type = 'checkbox';
   input.value = item;
   input.checked = checked.has(item);
   const text = node('span',item);
   if (visitIcons.includes(item)) input.setAttribute('aria-label', {'☕️':'コーヒー','🅿️':'駐車場','👞':'革靴'}[item]);
   if (!current.has(item)) {
    const previous = node('small','この端末の設定外');
    previous.className = 'hint';
    text.append(previous);
   }
   label.append(input,text);
   checkOptions.append(label);
  }
 }

 function readVisitChecks() {
  return Array.from(checkOptions.querySelectorAll('input:checked'),input => input.value);
 }

 function linkedCompany() {
  const card = rows.find(card => card.id === linkedCompanyId);
  return card?.company?.trim() || '';
 }
 function linkedNames() {
  const cards = rows.filter(card => linkedIds.has(card.id));
  const unavailable = linkedIds.size - cards.length;
  const names = cards.map(card => [card.person, card.company].filter(Boolean).join(' · ') || '氏名未入力');
  if (unavailable) names.push('参照できない名刺 ' + unavailable + '件');
  $('visitLinkedNames').textContent = names.length ? names.join('、') : '紐付けた名刺はありません。';
 }

 function renderCardPicker() {
  const list = $('visitCardChoices');
  list.replaceChildren();
  linkedNames();
  const term = fold($('visitCardSearch').value);
  const matches = rows.filter(card => !term || fold(card.company).includes(term) || fold(card.person).includes(term))
   .sort((a, b) => b.created - a.created);
  if (!matches.length) list.append(node('p', rows.length ? '該当する名刺はありません。' : '名刺一覧に登録された名刺がありません。'));
  for (const card of matches) {
   const label = node('label', '');
   const input = document.createElement('input');
   input.type = 'checkbox';
   input.checked = linkedIds.has(card.id);
   input.onchange = () => {
    if (input.checked) {
     linkedIds.add(card.id);
     if (card.company.trim()) linkedCompanyId = card.id;
    } else {
     linkedIds.delete(card.id);
     if (linkedCompanyId === card.id) linkedCompanyId = '';
    }
    linkedNames();
    if (linkedCompany()) afterSaveStatus.textContent = '名刺の社名を訪問会社名に反映します。';
    queueAfterSave();
   };
   label.append(input, node('span', [card.person || '氏名未入力', card.company].filter(Boolean).join(' · ')));
   list.append(label);
  }
 }

 function addFollowUp(item = {}) {
  const row = node('div', '');
  row.className = 'follow-up-row';
  const fields = node('div', '');
  fields.className = 'follow-up-fields';
  const date = document.createElement('input');
  date.type = 'date';
  date.value = item.date || '';
  const deadline = node('label', 'いつまでに');
  deadline.append(date);
  const task = document.createElement('input');
  task.type = 'text';
  task.placeholder = '例：見積書を送る';
  task.value = item.task || '';
  const description = node('label', '何をする');
  description.append(task);
  fields.append(deadline, description);
  const remove = node('button', 'この予定を削除');
  remove.type = 'button';
  remove.className = 'follow-up-remove';
  remove.onclick = () => {
   row.remove();
   if (!followUpContainer.children.length) addFollowUp();
   queueAfterSave();
  };
  row.append(fields, remove);
  followUpContainer.append(row);
  return task;
 }

 function showFollowUps(items) {
  followUpContainer.replaceChildren();
  if (!items.length) addFollowUp();
  for (const item of items) addFollowUp(item);
 }

 function readFollowUps() {
  return Array.from(followUpContainer.children, row => {
   const [date, task] = row.querySelectorAll('input');
   return {date:date.value, task:task.value};
  });
 }

 function loadAfterForm(visit) {
  const draft = afterDrafts.get(visit.id);
  const values = draft?.values ?? visit;
  afterVersion = draft?.version ?? visit.version;
  fillFields(afterForm, afterKeys, values);
  renderVisitChecks(values.checkedItems);
  showFollowUps(values.followUpDraft ?? visitCsv.followUps(values));
  linkedIds = new Set(values.cardIds);
  linkedCompanyId = '';
  afterSaveStatus.textContent = draft?.error || (draft ? '保存中…' : '変更は自動保存されます。');
 }

 async function openRecord(id) {
  if (finishedWrites.size) await Promise.all([...finishedWrites]);
  const visit = lookup(id);
  if (!visit || busy) return;
  show('visitRecord');
  activeId = id;
  loadMemo(visit);
  loadAfterForm(visit);
  $('visitCardSearch').value = '';
  $('visitCardPicker').open = false;
  updateRecord();
  renderCardPicker();
  message('');
 }

 function openCardPlan(card) {
  const {familyName,givenName,unparsedName} = output.nameParts(card);
  const person = [familyName,givenName].filter(Boolean).join('　') || unparsedName;
  const company = String(card.company ?? '').trim();
  openPlan(null, false, {id:card.id, fields:{
   date:today(), company:company || person || '社名未登録', person, place:String(card.address ?? '').trim(),
  }});
 }

 function nextUnplannedOrder(date) {
  return visits.reduce((highest, visit) =>
   visit.unplanned && visit.date === date ? Math.max(highest, Number(visit.visitOrder) || 0) : highest, 9) + 1;
 }

 function openPlan(visit, unplanned = false, cardPlan = null) {
  if (busy) return;
  show('visitPlan');
  stopAddressLookup();
  planId = visit?.id || '';
  planVersion = visit?.version || '';
  planUnplanned = visit?.unplanned === true || unplanned;
  planCardId = cardPlan?.id || '';
  planContact.open = !planCardId;
  addressStatus.textContent = autoPointText = '';
  $('visitAlreadyDone').checked = false;
  drawPlanControls(visit);
  fillFields(planForm, planFieldKeys, visit || cardPlan?.fields || {
   date:unplanned ? today() : day,
   company:unplanned ? '訪問先' : '',
   visitOrder:unplanned ? nextUnplannedOrder(today()) : '',
   time:unplanned ? visitCsv.asLocalInput(new Date()).slice(11,16) : '',
  });
  fillFields(planForm, actualKeys, {
   startedAt: visitCsv.asLocalInput(visit?.startedAt),
   endedAt: visitCsv.asLocalInput(visit?.endedAt),
  });
  destinationInput.value = visitRadar.pointText(visit?.destination);
  destinationSettings.open = Boolean(visit?.destination);
  updateDestinationMapLink();
  renderCardPlanSummary();
  locateCardAddress();
  message('');
 }

 function renderCardPlanSummary() {
  if (!planCardId) return;
  const {company,person,place,date} = readFields(planForm,['company','person','place','date']);
  $('visitCardPlanCompany').textContent = company;
  $('visitCardPlanPerson').textContent = person !== company ? person : '';
  const address = visitPlaceLink(place);
  const placeLine = $('visitCardPlanPlace');
  placeLine.replaceChildren();
  if (address) placeLine.append(address);
  $('visitCardPlanDate').textContent = date ? '訪問日 ' + date.replace(/-/g,'/') : '';
 }

 function stopAddressLookup() {
  addressLookup?.controller.abort();
  addressLookup = null;
 }

 function locateCardAddress() {
  const address = planForm.elements.namedItem('place').value.trim();
  if (!planCardId || !address || destinationInput.value.trim()) return;
  stopAddressLookup();
  const controller = new AbortController();
  const request = {controller};
  addressLookup = request;
  addressStatus.textContent = '住所からレーダー用の位置を確認中…';
  const timeout = setTimeout(() => controller.abort(), 7000);
  request.done = (async () => {
   try {
    const point = await visitGeocode.locate(address, controller.signal);
    if (addressLookup !== request) return null;
    if (point) {
     destinationInput.value = autoPointText = visitRadar.pointText(point);
     addressStatus.textContent = 'レーダーには町・丁目の代表地点を表示します。';
    } else {
     addressStatus.textContent = '住所から位置を特定できませんでした。座標は手動で入力できます。';
    }
    return point;
   } catch {
    if (addressLookup === request) addressStatus.textContent = '住所データを取得できませんでした。座標は手動で入力できます。';
    return null;
   } finally {
    clearTimeout(timeout);
    if (addressLookup === request) addressLookup = null;
   }
  })();
 }

 function updateDestinationMapLink() {
  const {company,place} = readFields(planForm,['company','place']);
  const placeMap = $('visitPlanPlaceMap');
  placeMap.hidden = !place;
  if (place) placeMap.href = mapSearch + encodeURIComponent(place);
  else placeMap.removeAttribute('href');

  const query = [company,place].filter(Boolean).join(' ');
  const link = $('visitDestinationMap');
  link.hidden = !query;
  if (query) link.href = mapSearch + encodeURIComponent(query);
  else link.removeAttribute('href');
 }

 function drawPlanControls(visit) {
  const state = visit && visitStage(visit);
  const hasActuals = state === '訪問中' || state === '訪問済み';
  const alreadyDone = !visit && planUnplanned && $('visitAlreadyDone').checked;
  $('visitCardPlanSummary').hidden = $('visitAddressSource').hidden = !planCardId;
  $('visitPlanContactLabel').hidden = !planCardId;
  $('visitPlanTitle').textContent = planCardId ? '名刺から訪問予定を登録' : planUnplanned ? (visit ? '予定外の訪問を編集' : '予定外の訪問を登録') :
   hasActuals ? '訪問記録を編集' : visit ? '訪問予定を編集' : '訪問予定を登録';
  $('saveVisitPlan').textContent = hasActuals ? '変更を保存' : planUnplanned ? '訪問を登録' : '予定を保存';
  $('visitAlreadyDoneLabel').hidden = Boolean(visit) || !planUnplanned;
  $('visitPlanTime').hidden = alreadyDone;
  $('visitPlanScheduleHint').hidden = alreadyDone;
  planForm.elements.namedItem('time').disabled = alreadyDone;
  $('visitActualFields').hidden = !hasActuals && !alreadyDone;
  $('visitEndField').hidden = state !== '訪問済み' && !alreadyDone;
 }

 async function refresh() {
  const currentSession = session;
  const changesAtStart = visitChanges;
  const key = appKey;
  const lock = appLock;
  const state = await storage.read(false);
  if (currentSession !== session || lock?.id !== appLock?.id) return;
  if (state.lock?.id !== lock?.id) {
   enterLocked(state.lock);
   return;
  }
  const latest = await storage.unpack(state.visits, key, 'visit');
  if (currentSession !== session || lock?.id !== appLock?.id || changesAtStart !== visitChanges) return;
  lunches = latest.filter(record => record.kind === 'lunch');
  visits = latest.filter(record => !isDayMemo(record) && record.kind !== 'lunch');
  dayMemos.clear();
  for (const record of latest) if (isDayMemo(record)) dayMemos.set(record.date,record);
  if (currentScreen === 'visits') renderHub();
  if (currentScreen === 'browse' && mode === 'cal') draw();
 }

 function enqueueWrite(operation) {
  const result = writeQueue.then(operation);
  writeQueue = result.catch(() => {});
  return result;
 }

 function updateVisit(id, expectedVersion, transform, updateVersion = true) {
  const currentSession = session;
  const operation = async () => {
   if (currentSession !== session || currentScreen === 'locked') return false;
   const lock = appLock;
   const key = appKey;
   const state = await storage.read(false);
   if (currentSession !== session || lock?.id !== appLock?.id) return false;
   if (state.lock?.id !== lock?.id) {
    enterLocked(state.lock);
    throw new Error('ロック設定が更新されました。');
   }
   const entry = state.visits.find(item => item.id === id);
   const [old] = await storage.unpack(entry ? [entry] : [], key, 'visit');
   if (expectedVersion && old?.version !== expectedVersion) {
    throw new Error('別の画面で訪問記録が更新されました。訪問一覧を開き直してください。');
   }
   const next = transform(old);
   if (next === undefined) return false;
   const visit = next && {...next, id, version: updateVersion ? crypto.randomUUID() : old.version};
   const packed = visit && await storage.pack({...visit,updatedAt:new Date().toISOString()}, key, 'visit');
   if (currentSession !== session || lock?.id !== appLock?.id) return false;
   await storage.write(lock, (_, store, prefs) => {
    if (packed) store.put(packed);
    else {store.delete(id); visitSync.markDeleted(prefs,false,id)}
   }, {revision: state.revision, lock: state.lock});
   if (currentSession !== session || lock?.id !== appLock?.id) return false;
   visitChanges++;
   if (visit?.kind === 'lunch' || old?.kind === 'lunch') {
    lunches = lunches.filter(item => item.id !== id);
    if (visit) lunches.push(visit);
   } else if (isDayMemo(visit)) dayMemos.set(visit.date,visit);
   else {
    visits = visits.filter(item => item.id !== id);
    if (visit) visits.push(visit);
   }
   return true;
  };
  return enqueueWrite(operation);
 }

 function rerenderActions() {
  updateNavigation();
  planForm.querySelector('[type="submit"]').disabled = busy;
  $('addVisit').disabled = busy;
  $('addSimpleVisit').disabled = busy;
  dayMemoButton.disabled = busy;
  $('addUnplanned').disabled = busy;
  $('showRadar').disabled = busy;
  $('useDestinationPosition').disabled = busy;
  $('visitCsvForm').querySelector('[type="submit"]').disabled = busy;
  if (currentScreen === 'visits') renderHub();
  if (currentScreen === 'visitRecord') updateRecord();
 }

 async function runAction(action) {
  if (busy) return false;
  busy = true;
  rerenderActions();
  message('');
  try {
   return await action();
  } catch (error) {
   message(error?.message || '訪問記録を保存できませんでした。');
   return false;
  } finally {
   busy = false;
   rerenderActions();
  }
 }

 function currentLocation() {
  return new Promise(resolve => {
   if (!navigator.geolocation) return resolve(null);
   try {
    navigator.geolocation.getCurrentPosition(position => {
     const {latitude, longitude, accuracy} = position.coords;
     resolve({latitude, longitude, accuracy, timestamp: new Date(position.timestamp).toISOString()});
    }, () => resolve(null), {timeout: 8000, maximumAge: 0, enableHighAccuracy: true});
   } catch {
    resolve(null);
   }
  });
 }

 async function recordArrival(visit, parking = false) {
  if (!visit || busy || visitStage(visit) !== '予定' || visit.date !== today()) return;
  if (parking && locatingParking.has(visit.id)) return;
  if (parking && visit.parkedAt) return updateParkingLocation(visit);
  const timestamp = new Date().toISOString();
  const timeKey = parking ? 'parkedAt' : 'startedAt';
  const locationKey = parking ? 'parkingLocation' : 'location';
  const pending = parking ? locatingParking : locating;
  const currentSession = session;
  pending.add(visit.id);
  const locationRequest = currentLocation();
  const saved = await runAction(() => updateVisit(visit.id, visit.version, old =>
   old && visitStage(old) === '予定' && !old[timeKey] ? {...old, [timeKey]:timestamp, [locationKey]:null} : undefined));
  if (currentSession !== session) return;
  if (!saved) {
   pending.delete(visit.id);
   redrawArrival(visit.id);
   return;
  }
  if (parking) {
   if (currentScreen === 'visitRecord' && activeId === visit.id) afterVersion = lookup(visit.id).version;
   message('駐車完了時刻を記録しました。');
  } else {
   openRecord(visit.id);
  }
  const location = await locationRequest;
  if (currentSession !== session) return;
  if (location) {
   try {
    if (parking) await storeParkingLocation(visit.id,timestamp,location);
    else await updateVisit(visit.id, null, old => old?.startedAt === timestamp ? {...old,location} : undefined, false);
   } catch {
    // A timestamp already exists even when recording the position fails.
   }
  }
  if (currentSession !== session) return;
  pending.delete(visit.id);
  redrawArrival(visit.id);
 }

 function storeParkingLocation(id, parkedAt, location) {
  return updateVisit(id, null, old => {
   if (old?.parkedAt !== parkedAt || old.cancelled ||
       Date.parse(old.parkingLocation?.timestamp) > Date.parse(location.timestamp)) return undefined;
   return {...old,parkingLocation:location};
  },false);
 }

 async function updateParkingLocation(visit) {
  const currentSession = session;
  locatingParking.add(visit.id);
  message('');
  redrawArrival(visit.id);
  try {
   const location = await currentLocation();
   if (currentSession !== session) return;
   if (!location) throw new Error('駐車位置を取得できませんでした。前回の駐車記録を保持しました。');
   const saved = await storeParkingLocation(visit.id,visit.parkedAt,location);
   if (saved && currentSession === session && arrivalVisible(visit.id)) message('駐車位置を更新しました。');
  } catch (error) {
   if (currentSession === session && arrivalVisible(visit.id)) message(error?.message || '駐車位置を更新できませんでした。');
  } finally {
   if (currentSession === session) {
    locatingParking.delete(visit.id);
    redrawArrival(visit.id);
   }
  }
 }

 function arrivalVisible(id) {
  return currentScreen === 'visits' || (currentScreen === 'visitRecord' && activeId === id);
 }

 function redrawArrival(id) {
  if (currentScreen === 'visits') renderHub();
  if (currentScreen === 'visitRecord' && activeId === id) updateRecord();
 }

 $('visitsTab').onclick = () => {
  if (currentScreen === 'browse' && mode === 'cal' && visitCsv.date(selected)) day = selected;
  else day ||= today();
  show('visits');
  message('');
  refresh().catch(() => message('訪問記録を読み込めませんでした。'));
 };
 $('todayVisits').onclick = () => {
  day = today();
  renderHub();
 };
 $('visitDay').onchange = () => {
  day = $('visitDay').value || today();
  renderHub();
 };
 $('addVisit').onclick = () => openPlan();
 $('addUnplanned').onclick = () => openPlan(null,true);
 for (const key of ['company','person','place','date']) planForm.elements.namedItem(key).oninput = () => {
  updateDestinationMapLink();
  renderCardPlanSummary();
  if (key === 'place' && planCardId) {
   stopAddressLookup();
   if (autoPointText && destinationInput.value === autoPointText) destinationInput.value = '';
   addressStatus.textContent = autoPointText = '';
  }
 };
 planForm.elements.namedItem('place').onchange = locateCardAddress;
 for (const key of ['date','company']) planForm.elements.namedItem(key).oninvalid = () => {planContact.open = true};
 destinationInput.oninput = () => {
  stopAddressLookup();
  addressStatus.textContent = autoPointText = '';
 };
 $('useDestinationPosition').onclick = () => runAction(async () => {
  const point = await currentLocation();
  if (currentScreen !== 'visitPlan') return;
  if (point) {
   destinationInput.oninput();
   destinationInput.value = visitRadar.pointText(visitCsv.coordinates(point.latitude,point.longitude));
  } else message('現在地を取得できませんでした。訪問先の座標を入力してください。');
 });
 $('visitAlreadyDone').onchange = () => drawPlanControls(lookup(planId));
 $('simpleModeToggle').onchange = async event => {
  const enabled = event.target.checked;
  if (enabled === simpleMode) return;
  if (enabled) {
   simpleMode = true;
   localStorage.setItem(simpleModeKey,'1');
   renderSimpleModeSettings();
   if (currentScreen === 'visits') renderHub();
   return;
  }
  const completed = await runAction(async () => {
   if (!await flushAfterSaves()) return false;
   const pending = visits.filter(visit => visit.simple && !visit.cancelled);
   for (const visit of pending) {
    const saved = await updateVisit(visit.id,visit.version,old =>
     old?.simple ? {...old,simple:false,completed:true} : undefined);
    if (!saved) return false;
   }
   return true;
  });
  if (!completed) {
   event.target.checked = true;
   return;
  }
  simpleMode = false;
  localStorage.removeItem(simpleModeKey);
  renderSimpleModeSettings();
  if (currentScreen === 'visits') renderHub();
 };
 $('addSimpleVisit').onclick = async () => {
  if (busy || !simpleMode) return;
  const id = crypto.randomUUID();
  const timestamp = new Date().toISOString();
  const currentSession = session;
  const locationRequest = currentLocation();
  const record = {
   ...newVisit(),date:today(),time:visitCsv.asLocalInput(timestamp).slice(11,16),
   company:'',person:'',place:'',purpose:'',visitor:'',visitorRole:'',intentOwner:'',
   startedAt:timestamp,location:null,simple:true
  };
  const saved = await runAction(() => updateVisit(id,null,() => record));
  if (!saved || currentSession !== session) return;
  const location = await locationRequest;
  if (currentSession !== session || !location) return;
  try {
   await updateVisit(id,null,old => old?.startedAt === timestamp ? {...old,location} : undefined,false);
  } catch {}
 };
 $('copyVisitReport').onclick = async () => {
  if (!reportText.value) return;
  try {
   await navigator.clipboard.writeText(reportText.value);
   message('日報の下書きをコピーしました。');
  } catch {
   reportText.focus();
   reportText.select();
   message('選択した下書きをコピーしてください。');
  }
 };
 $('copyVisitOverviewPrompt').onclick = async () => {
  const prompt = dailyOverviewPrompt(visits.filter(visit => visit.date === day));
  if (!prompt) return;
  try {
   await navigator.clipboard.writeText(prompt);
   $('visitOverviewPromptStatus').textContent = 'Google AI用プロンプトをコピーしました。';
  } catch {
   $('visitOverviewPromptStatus').textContent = 'コピーできませんでした。端末のクリップボード権限を確認してください。';
  }
 };
 $('visitOverviewBulkText').oninput = queueBulkOverviewApply;

 planForm.onsubmit = async event => {
  event.preventDefault();
  const values = readFields(planForm, planFieldKeys);
  const existing = lookup(planId);
  const alreadyDone = !existing && planUnplanned && $('visitAlreadyDone').checked;
  if (!visitCsv.date(values.date) || !values.company) {
   message('訪問日と会社名を入力してください。');
   return;
  }
  const visitOrder = visitCsv.order(values.visitOrder);
  if ((values.visitOrder && !visitOrder) || (!alreadyDone && values.time && !timeFormat.test(values.time))) {
   message('訪問時刻と、訪問順（1以上の整数）を確認してください。');
   return;
  }
  if (!alreadyDone && !values.time && !visitOrder) {
   message('訪問時刻か訪問順を入力してください。');
   return;
  }
  const coordinates = destinationInput.value.trim();
  values.destination = visitRadar.parsePoint(coordinates);
  if (coordinates && !values.destination) {
   destinationSettings.open = true;
   message('訪問先の緯度・経度を確認してください。');
   return;
  }
  const id = planId || crypto.randomUUID();
  const state = existing && visitStage(existing);
  const hasActuals = state === '訪問中' || state === '訪問済み' || alreadyDone;
  if (hasActuals) {
   const actual = readFields(planForm, actualKeys);
   for (const key of actualKeys) {
    const stamp = visitCsv.timestamp(actual[key],values.date);
    if (actual[key] && !stamp) {
     message('実績の日時を確認してください。');
     return;
    }
    const matchesOriginal = stamp && Math.floor(Date.parse(stamp)/1000) === Math.floor(Date.parse(existing?.[key])/1000);
    values[key] = matchesOriginal ? existing[key] : stamp;
   }
   if (((state === '訪問中' || alreadyDone) && !values.startedAt) ||
       (values.endedAt && (!values.startedAt || values.endedAt < values.startedAt))) {
    message('開始日時と終了日時を確認してください。');
    return;
   }
   values.completed = state === '訪問済み' || alreadyDone;
  }
  if (alreadyDone) {
   const startedDay = visitCsv.asLocalInput(values.startedAt);
   if (startedDay.slice(0,10) !== values.date) {
    message('訪問日と訪問開始日時の日付を揃えてください。');
    return;
   }
   values.time = startedDay.slice(11,16);
  }
  const pending = addressLookup?.done;
  const cardId = planCardId;
  const currentSession = session;
  const saved = await runAction(async () => {
   if (!coordinates && pending) values.destination = await pending;
   if (currentSession !== session) return false;
   return updateVisit(id, planVersion, old => {
    const base = old || {...newVisit(),unplanned:planUnplanned};
    if (!old && cardId) base.cardIds = [cardId];
    const next = {...base, ...values};
    if (visitOrder) next.visitOrder = visitOrder;
    else delete next.visitOrder;
    return next;
   });
  });
  if (saved) {
   day = values.date;
   goBack();
   if (currentScreen === 'visitRecord') {
    afterVersion = lookup(id).version;
    updateRecord();
   }
   if (!existing && lookup(id)?.unplanned && (alreadyDone || values.date === today())) openRecord(id);
   const missingPoint = cardId && values.place && !values.destination;
   message(missingPoint ? '訪問予定を保存しました。座標は訪問予定の編集画面から設定できます。' :
    hasActuals ? '訪問記録を保存しました。' : '訪問予定を保存しました。');
  }
 };

 function newVisit() {
  return {startedAt:'',endedAt:'',location:null,note:'',result:'',followUpDate:'',followUpTask:'',cardIds:[]};
 }

 function scheduleCustomers(selected) {
  const date = day || today();
  const visitKey = visit => JSON.stringify([visit.date,visit.time,visit.visitOrder ?? '',...[visit.company,visit.person,visit.place].map(fold)]);
  return runAction(() => enqueueWrite(async () => {
   const currentSession = session;
   const lock = appLock;
   const key = appKey;
   const state = await storage.read(false);
   if (currentSession !== session || lock?.id !== appLock?.id) return false;
   if (state.lock?.id !== lock?.id) {
    enterLocked(state.lock);
    return false;
   }
   const existing = await storage.unpack(state.visits,key,'visit');
   const keys = new Set(existing.filter(visit => !isDayMemo(visit) && visit.kind !== 'lunch' && !visit.cancelled).map(visitKey));
   const packed = [];
   for (const item of selected) {
    const candidate = {...newVisit(),...item,date,intentOwner:''};
    const signature = visitKey(candidate);
    if (keys.has(signature)) continue;
    keys.add(signature);
    const record = {...candidate,id:crypto.randomUUID(),version:crypto.randomUUID()};
    packed.push(await storage.pack({...record,updatedAt:new Date().toISOString()},key,'visit'));
   }
   if (currentSession !== session || lock?.id !== appLock?.id) return false;
   if (packed.length) {
    await storage.write(lock,(_,store) => {for (const value of packed) store.add(value)}, {revision:state.revision,lock});
    await refresh();
   }
   return {added:packed.length,skipped:selected.length-packed.length};
  }));
 }

 async function visitForRecordAction() {
  const id = activeId;
  if (busy) return null;
  if (!await flushAfterSave(id) || busy || currentScreen !== 'visitRecord' || activeId !== id) return null;
  return lookup(id);
 }

 $('editVisitPlan').onclick = async () => {
  const visit = await visitForRecordAction();
  if (visit) openPlan(visit);
 };
 $('cancelVisit').onclick = async () => {
  const visit = lookup(activeId);
  if (!visit || busy || !['予定','中止'].includes(visitStage(visit))) return;
  const cancelled = !visit.cancelled;
  if (await runAction(() => updateVisit(visit.id, visit.version, old => ({...old,cancelled})))) {
   afterVersion = lookup(visit.id).version;
   message(cancelled ? '訪問を中止しました。' : '中止を取り消しました。');
  }
 };
 $('deleteVisit').onclick = async () => {
  const visit = await visitForRecordAction();
  if (!visit || !confirm('この訪問記録を削除しますか？')) return;
  if (await runAction(() => updateVisit(visit.id, visit.version, () => null))) {
   memoDrafts.delete(visit.id);
   for (let i=pageHistory.length-1; i>=0; i--) {
    if (pageHistory[i].visitRecord?.id === visit.id || pageHistory[i].visitPlan?.id === visit.id) pageHistory.splice(i,1);
   }
   if (pageHistory.length) goBack();
   else show('visits');
   message('訪問記録を削除しました。');
  }
 };
 $('startVisit').onclick = () => recordArrival(lookup(activeId));
 $('parkVisit').onclick = () => recordArrival(lookup(activeId), true);
 liveMemo.oninput = () => {
  const visit = lookup(activeId);
  if (visit && visitStage(visit) === '訪問中') memoDrafts.set(visit.id,liveMemo.value);
 };
 $('endVisit').onclick = async () => {
  const visit = lookup(activeId);
  if (!visit || visitStage(visit) !== '訪問中' || busy) return;
  const endedAt = new Date().toISOString();
  if (endedAt < visit.startedAt) {
   message('訪問開始日時を確認してください。開始より前の時刻で終了できません。');
   return;
  }
  const inVisitNote = liveMemo.value;
  if (await runAction(() => updateVisit(visit.id, visit.version, old =>
   old && visitStage(old) === '訪問中' ? {...old,endedAt,inVisitNote} : undefined))) {
   memoDrafts.delete(visit.id);
   afterVersion = lookup(visit.id).version;
   updateRecord();
   renderCardPicker();
   message(inVisitNote ? '訪問終了と訪問中のメモを保存しました。' : '訪問終了を記録しました。');
  }
 };
 $('resumeVisit').onclick = async () => {
  const visit = await visitForRecordAction();
  if (!visit?.startedAt || visitStage(visit) !== '訪問済み') return;
  if (await runAction(() => updateVisit(visit.id, visit.version, old => ({...old, endedAt:'', completed:false})))) {
   afterVersion = lookup(visit.id).version;
   loadMemo(lookup(visit.id));
   message('訪問中に戻しました。');
  }
 };
 $('addFollowUp').onclick = () => addFollowUp().focus();
 $('visitCardSearch').oninput = renderCardPicker;
 function queueAfterSave() {
  const visit = lookup(activeId);
  if (!visit || currentScreen !== 'visitRecord' || visitStage(visit) !== '訪問済み') return;
  const id = visit.id;
  let draft = afterDrafts.get(id);
  if (!draft) {
   draft = {version:afterVersion};
   afterDrafts.set(id,draft);
  }
  const reminders = readFollowUps().map(({date,task}) => ({date,task:task.trim()})).filter(item => item.date || item.task);
  const followUps = reminders.filter(item => visitCsv.date(item.date) && item.task);
  draft.values = {
   ...readFields(afterForm, afterKeys), followUps, followUpDate:followUps[0]?.date || '', followUpTask:followUps[0]?.task || '',
   followUpDraft:reminders.length > followUps.length ? reminders : null, cardIds:[...linkedIds], checkedItems:readVisitChecks(),
   ...(linkedCompany() ? {company:linkedCompany()} : {}),
  };
  draft.error = '';
  afterSaveStatus.textContent = '保存中…';
  clearTimeout(draft.timer);
  if (!draft.pending) draft.timer = setTimeout(() => flushAfterSave(id), 350);
 }

 function flushAfterSave(id = activeId) {
  const draft = afterDrafts.get(id);
  if (!draft) return Promise.resolve(true);
  clearTimeout(draft.timer);
  if (draft.pending) return draft.pending;
  const visible = () => currentScreen === 'visitRecord' && activeId === id;
  if (visible()) afterSaveStatus.textContent = '保存中…';
  draft.pending = (async () => {
   try {
    while (afterDrafts.get(id) === draft) {
     const values = draft.values;
     const saved = await updateVisit(id,draft.version,old => {
      if (!old || visitStage(old) !== '訪問済み') return undefined;
      const next = {...old,...values};
      if (!next.followUpDraft) delete next.followUpDraft;
      return next;
     });
     if (afterDrafts.get(id) !== draft) return false;
     if (!saved) throw new Error('訪問後の内容を保存できませんでした。');
     draft.version = lookup(id).version;
     if (activeId === id) afterVersion = draft.version;
     if (draft.values !== values) continue;
     afterDrafts.delete(id);
     if (visible()) afterSaveStatus.textContent = '自動保存しました。';
     if (currentScreen === 'visits') renderHub();
     return true;
    }
    return false;
   } catch (error) {
    if (afterDrafts.get(id) !== draft) return false;
    draft.error = '自動保存できませんでした。' + (error?.message || '「今すぐ保存」で再試行してください。');
    if (visible()) afterSaveStatus.textContent = draft.error;
    else message(draft.error);
    return false;
   } finally {
    draft.pending = null;
   }
  })();
  return draft.pending;
 }

 async function flushAfterSaves() {
  await Promise.all([...finishedWrites]);
  const afterSaved = await Promise.all([...afterDrafts.keys()].map(id => flushAfterSave(id)));
  const overviewSaved = await Promise.all([...overviewDrafts.keys()].map(id => flushCompanyOverview(id)));
  const simpleSaved = await Promise.all([...simpleDrafts.keys()].map(id => flushSimpleSave(id)));
  return [...afterSaved,...overviewSaved,...simpleSaved].every(Boolean);
 }

 afterForm.oninput = event => {
  if (afterKeys.includes(event.target.name) || followUpContainer.contains(event.target)) queueAfterSave();
 };
 checkOptions.onchange = queueAfterSave;
 afterForm.onsubmit = event => {
  event.preventDefault();
  if (!busy) return flushAfterSave();
 };

 function downloadCsv(content, name) {
  const file = new Blob([content], {type:'text/csv;charset=utf-8'});
  const url = URL.createObjectURL(file);
  const link = node('a','');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url),30000);
 }

 $('downloadVisitTemplate').onclick = () => downloadCsv(visitCsv.template(day || today()), '訪問記録_取り込み用ひな形.csv');
 $('exportVisitCsv').onclick = async () => {
  const currentDay = day;
  if (await runAction(async () => {
   if (!await flushAfterSaves()) return false;
   await refresh();
   if (currentScreen !== 'visits') return false;
   const daily = visits.filter(visit => visit.date === currentDay).sort(visitCsv.compareSchedule);
   downloadCsv(visitCsv.encode(daily), '訪問記録_' + currentDay + '.csv');
   return true;
  })) message(currentDay + ' の訪問CSVを出力しました。');
 };

 function importVisits(file) {
  const sessionAtStart = session;
  return enqueueWrite(async () => {
   const incoming = await visitCsv.read(file);
   if (!incoming.length) {
    message('取り込める訪問記録がありません。');
    return false;
   }
   const lock = appLock;
   const key = appKey;
   const state = await storage.read(false);
   if (sessionAtStart !== session || lock?.id !== appLock?.id) return false;
   if (state.lock?.id !== lock?.id) {
    enterLocked(state.lock);
    return false;
   }
   const existing = await storage.unpack(state.visits, key, 'visit');
   const sameContent = new Set(existing.filter(record => !isDayMemo(record) && record.kind !== 'lunch').map(visitCsv.fingerprint));
   const additions = [];
   let skipped = 0;
   for (const record of incoming) {
    const entry = {...record, cardIds:record.cardIds ?? []};
    const signature = visitCsv.fingerprint(entry);
    if (sameContent.has(signature)) {
     skipped++;
     continue;
    }
    sameContent.add(signature);
    additions.push({...entry,id:crypto.randomUUID(),version:crypto.randomUUID()});
   }
   const counts = '新規追加 ' + additions.length + '件、同じ内容のため省略 ' + skipped + '件';
   if (sessionAtStart !== session || lock?.id !== appLock?.id) return false;
   if (!additions.length) {
    message('追加する訪問記録がありません。' + counts);
    return false;
   }
   if (!confirm(counts + '。既存の訪問記録を残したまま追加しますか？')) return false;
   const packed = [];
   for (const visit of additions) packed.push(await storage.pack({...visit,updatedAt:new Date().toISOString()}, key, 'visit'));
   if (sessionAtStart !== session || lock?.id !== appLock?.id) return false;
   await storage.write(lock, (_, store) => {for (const item of packed) store.add(item)}, {revision:state.revision,lock});
   if (sessionAtStart !== session || lock?.id !== appLock?.id) return false;
   if (!additions.some(visit => visit.date === day)) day = additions.map(visit => visit.date).sort()[0];
   await refresh();
   message('CSVを取り込みました。' + counts);
   return true;
  });
 }

 $('visitCsvForm').onsubmit = async event => {
  event.preventDefault();
  const file = $('visitCsvFile').files[0];
  if (file && await runAction(() => importVisits(file))) $('visitCsvForm').reset();
 };

 function stopTimer() {
  clearTimeout(timer);
  timer = undefined;
 }
 function tick() {
  if (currentScreen !== 'visits') return;
  renderHub();
  timer = setTimeout(tick, 60000 - Date.now() % 60000);
 }
 document.addEventListener('visibilitychange', () => {
  if (document.hidden) flushAfterSaves();
  else if (currentScreen === 'visits') {
   stopTimer();
   tick();
  }
 });
 window.addEventListener('pagehide', flushAfterSaves);

 function render(screen) {
  stopTimer();
  if (screen !== 'visitPlan') stopAddressLookup();
  if (screen === 'visits') {
   day ||= today();
   tick();
  } else {
   radar.draw();
  }
  if (screen === 'settings') {
   renderCheckSettings();
   renderSimpleModeSettings();
   radar.renderSettings();
  }
 }

 function snapshot(state) {
  if (state.screen === 'visitPlan') {
   state.visitPlan = {id:planId, version:planVersion, unplanned:planUnplanned, cardId:planCardId, contactOpen:planContact.open,
    alreadyDone:$('visitAlreadyDone').checked,fields: readFields(planForm, [...planFieldKeys,...actualKeys]),
    coordinates:destinationInput.value,destinationOpen:destinationSettings.open, autoPointText,
    addressStatus:addressLookup ? '' : addressStatus.textContent};
  } else if (state.screen === 'visitRecord') {
   state.visitRecord = {id:activeId, picker:$('visitCardPicker').open, query:$('visitCardSearch').value};
  }
 }

 function restoreScreen(state) {
  if (state.visitPlan) {
   const plan = state.visitPlan;
   planId = plan.id;
   planVersion = plan.version;
   planUnplanned = plan.unplanned;
   planCardId = plan.cardId;
   planContact.open = plan.contactOpen;
   autoPointText = plan.autoPointText;
   addressStatus.textContent = plan.addressStatus;
   $('visitAlreadyDone').checked = plan.alreadyDone;
   fillFields(planForm, [...planFieldKeys,...actualKeys], plan.fields);
   destinationInput.value = plan.coordinates;
   destinationSettings.open = plan.destinationOpen;
   updateDestinationMapLink();
   drawPlanControls(lookup(planId));
   renderCardPlanSummary();
   if (!plan.addressStatus) locateCardAddress();
  }
  if (state.visitRecord) {
   const record = state.visitRecord;
   activeId = record.id;
   const visit = lookup(activeId);
   if (!visit) return;
   loadMemo(visit);
   loadAfterForm(visit);
   $('visitCardSearch').value = record.query;
   $('visitCardPicker').open = record.picker;
   updateRecord();
   renderCardPicker();
  }
 }

 function clear() {
  finishedCards.clear(); $('finishedStrip').replaceChildren(); closeFinished();
  mapPosition = locatingSession = null;
  $('mapLocationStatus').textContent = '現在地は自動同期時に取得します。';
  clearRoute();
  $('visitRoute').hidden = true;
  $('showRoute').setAttribute('aria-expanded','false');
  session++;
  stopTimer();
  visits = [];
  lunches = []; closeLunch(); $('lunchList').replaceChildren();
  dayMemos.clear();
  dayMemoDrafts.clear();
  dayMemoForm.hidden = true;
  dayMemoButton.setAttribute('aria-expanded','false');
  dayMemoText.value = dayMemoStatus.textContent = $('visitDayMemoDate').textContent = '';
  day = lastToday = activeId = planId = planVersion = afterVersion = '';
  planCardId = autoPointText = addressStatus.textContent = '';
  stopAddressLookup();
  for (const id of ['visitCardPlanCompany','visitCardPlanPerson','visitCardPlanPlace','visitCardPlanDate']) $(id).textContent = '';
  locating.clear();
  locatingParking.clear();
  linkedIds.clear();
  memoDrafts.clear();
  for (const draft of simpleDrafts.values()) clearTimeout(draft.timer);
  simpleDrafts.clear();
  for (const draft of afterDrafts.values()) clearTimeout(draft.timer);
  afterDrafts.clear();
  afterSaveStatus.textContent = '';
  liveMemo.value = '';
  savedMemo.open = false;
  savedMemoText.textContent = '';
  planForm.reset();
  updateDestinationMapLink();
  afterForm.reset();
  checkOptions.replaceChildren();
  checkName.value = '';
  checkStatus.textContent = '';
  destinationInput.value = '';
  radar.clear();
  customers.clear();
  reportText.value = '';
  $('visitReport').open = false;
  followUpContainer.replaceChildren();
  $('visitCsvForm').reset();
  $('visitCsvPanel').open = false;
  $('visitCardSearch').value = '';
  for (const id of ['visitHero','visitList','visitSummary','visitStatus','visitLinkedNames','visitCardChoices']) $(id).replaceChildren();
 }

 function validateBackup(records) {
  if (records === undefined) return [];
  if (!Array.isArray(records)) throw new Error();
  const dateTime = value => typeof value === 'string' && (value === '' || Number.isFinite(Date.parse(value)));
  const finiteIn = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
  function readLocation(location) {
   if (location === null) return null;
   if (!location || !finiteIn(location.latitude,-90,90) || !finiteIn(location.longitude,-180,180) ||
       !finiteIn(location.accuracy,0,Infinity) || !dateTime(location.timestamp) || !location.timestamp) throw new Error();
   return {latitude:location.latitude,longitude:location.longitude,accuracy:location.accuracy,timestamp:location.timestamp};
  }
  return records.map(record => {
   if (record?.kind === 'lunch') {
    const {id,version,date,shop,amount,recordedAt,location} = record;
    if (typeof id !== 'string' || !id || typeof version !== 'string' || !version || !visitCsv.date(date) ||
     typeof shop !== 'string' || !(amount === null || (Number.isSafeInteger(amount) && amount >= 0)) || !recordedAt || !dateTime(recordedAt)) throw new Error();
    return {id,version,date,kind:'lunch',shop,amount,recordedAt,location:readLocation(location)};
   }
   if (isDayMemo(record)) {
    const {id,version,date,text} = record;
    if (typeof date !== 'string' || !dateFormat.test(date) || !visitCsv.date(date) || id !== dayMemoId(date) ||
        typeof version !== 'string' || !version || typeof text !== 'string') throw new Error();
    return {id,version,kind:'dayMemo',date,text};
   }
   const visitOrder = visitCsv.order(record?.visitOrder);
   if (!record || typeof record.id !== 'string' || !record.id || typeof record.version !== 'string' || !record.version ||
       ![...planKeys, ...legacyAfterKeys].every(key => typeof record[key] === 'string') ||
       !dateFormat.test(record.date) || (record.time && !timeFormat.test(record.time)) || (!record.time && !visitOrder) ||
       (record.visitOrder !== undefined && (typeof record.visitOrder !== 'number' || !visitOrder)) ||
       (record.followUpDate && !dateFormat.test(record.followUpDate)) ||
       !dateTime(record.startedAt) || !dateTime(record.endedAt) || (record.endedAt && !record.startedAt) ||
       !Array.isArray(record.cardIds) || !record.cardIds.every(id => typeof id === 'string') ||
       (record.completed !== undefined && typeof record.completed !== 'boolean') ||
       (record.cancelled !== undefined && typeof record.cancelled !== 'boolean') ||
       (record.simple !== undefined && typeof record.simple !== 'boolean') ||
       (record.cancelled && (record.startedAt || record.endedAt || record.completed))) throw new Error();
   const parkedAt = record.parkedAt ?? '';
   const parkingLocation = readLocation(record.parkingLocation ?? null);
   if (!dateTime(parkedAt) || (parkingLocation && !parkedAt)) throw new Error();
   const reminders = record.followUps;
   if (reminders !== undefined && (!Array.isArray(reminders) || reminders.some(item =>
    typeof item?.date !== 'string' || !visitCsv.date(item.date) || typeof item.task !== 'string' || !item.task.trim()))) throw new Error();
   const followUps = reminders?.map(({date,task}) => ({date,task}));
   const draft = record.followUpDraft;
   if (draft !== undefined && (!Array.isArray(draft) || draft.some(item =>
    typeof item?.date !== 'string' || (item.date && !visitCsv.date(item.date)) ||
    typeof item.task !== 'string' || (!item.date && !item.task.trim())))) throw new Error();
   const followUpDraft = draft?.map(({date,task}) => ({date,task}));
   const checkedItems = record.checkedItems === undefined ? [] : visitCsv.checklist(record.checkedItems);
   const destination = visitCsv.coordinates(record.destination?.latitude,record.destination?.longitude);
   if (record.destination != null && !destination) throw new Error();
   if ([...visitContextKeys,'result','inVisitNote','companyOverview'].some(key => record[key] !== undefined && typeof record[key] !== 'string') ||
       (record.unplanned !== undefined && typeof record.unplanned !== 'boolean')) throw new Error();
   return {id:record.id,version:record.version,...Object.fromEntries([...planKeys,...legacyAfterKeys].map(key=>[key,record[key]])),
    startedAt:record.startedAt,endedAt:record.endedAt,completed:record.completed === true,cancelled:record.cancelled === true,
    location:readLocation(record.location),parkedAt,parkingLocation,...(followUps && {followUps}),
    cardIds:[...new Set(record.cardIds)], unplanned:record.unplanned === true,
    visitor:record.visitor || '',intentOwner:record.intentOwner || '',result:record.result || '',
    ...(record.visitorRole?.trim() ? {visitorRole:record.visitorRole.trim()} : {}), ...(visitOrder ? {visitOrder} : {}),
    ...(record.inVisitNote ? {inVisitNote:record.inVisitNote} : {}),
    ...(record.simple === true ? {simple:true} : {}),
    ...(record.companyOverview?.trim() ? {companyOverview:record.companyOverview.trim()} : {}),
    ...(checkedItems.length ? {checkedItems} : {}),
    ...(followUpDraft?.length ? {followUpDraft} : {}), ...(destination ? {destination} : {})};
  });
 }

 function calendarVisits() {
  const dates = new Map();
  for (const visit of visits) {
   if (visitStage(visit) === '中止') continue;
   if (!dates.has(visit.date)) dates.set(visit.date, []);
   dates.get(visit.date).push(visit);
  }
  return dates;
 }
 return {stageLabel,companyVisitSummary,customerCompanies,updateMapPosition,calendarVisits, render, snapshot, restoreScreen, validateBackup, refresh, clear, openCardPlan, flushAfterSave, flushAfterSaves, isDayMemo, isBusy:()=>busy};
})();
