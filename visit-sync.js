'use strict';

const visitSync = (() => {
 const scope = location.pathname.replace(/index\.html$/, '');
 const projectUrl = "https://iimwbuykznylyrauwvyu.supabase.co";
 const publishableKey = "sb_publishable_ff-aeS96bLMCdBjRGTLqUQ_8ygzqeE-";
 const panel = $('visitSync');
 const status = $('visitSyncStatus');
 const conflictList = $('visitSyncConflicts');
 const dialog = $('visitSyncDialog');
 const login = $('visitSyncLogin');
 const logout = $('visitSyncLogout');
 const synchronize = $('visitSyncNow');
 const synchronizeCards = $('cardSyncNow');
 const autoToggle = $('visitSyncAuto');
 const locationAutoToggle = $('visitLocationAuto');
 const headerRefresh = $('refreshNow');
 const autoSyncKey = 'meishi:' + scope + ':auto-sync';
 const locationAutoKey = 'meishi:' + scope + ':location-auto';
 let connection;
 let sdk;
 let busy = false;
 const pendingConflicts = new Map();
 const timestamp = new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',dateStyle:'medium',timeStyle:'medium'});
 function updated(record) {
  const time = Date.parse(record.updatedAt);
  return Number.isFinite(time) ? timestamp.format(time) : '更新日時の記録なし';
 }

 function readSaved(key) {
  try {return JSON.parse(localStorage.getItem(key) || 'null')} catch {return null}
 }

 function autoSyncEnabled() {
  return localStorage.getItem(autoSyncKey) !== '0';
 }
 function locationAutoEnabled() {
  return localStorage.getItem(locationAutoKey) !== '0';
 }
 function renderAutoSyncSetting() {
  if (autoToggle) {
   autoToggle.checked = autoSyncEnabled();
   $('visitSyncAutoStatus').textContent = autoToggle.checked ?
    '自動更新は有効です。約30秒ごと、アプリを開いたとき、通信復帰時に情報を取得します。' :
    '自動更新は停止中です。画面上部の「更新」ボタンで必要なときに情報を取得できます。';
  }
  if (locationAutoToggle) {
   locationAutoToggle.checked = locationAutoEnabled();
   $('visitLocationAutoStatus').textContent = locationAutoToggle.checked ?
    '位置情報は自動取得します。取得には数秒かかる場合があります。' :
    '位置情報の自動取得は停止中です。画面上部の「更新」ボタンで必要なときに取得できます。';
  }
 }
 function setBusy(value) {
  busy = value;
  for (const field of panel.querySelectorAll('input,button,select')) field.disabled = busy;
  if (headerRefresh) {
   headerRefresh.disabled = busy;
   headerRefresh.textContent = busy ? '更新中…' : '更新';
  }
  setEditorBusy(busy);
 }

 function loadSdk() {
  if (sdk) return sdk;
  sdk = new Promise((resolve,reject) => {
   const script = document.createElement('script');
   script.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2';
   script.crossOrigin = 'anonymous';
   script.onload = () => {
    if (typeof window.supabase?.createClient === 'function') resolve(window.supabase);
    else reject(new Error('同期用ライブラリを読み込めませんでした。'));
   };
   script.onerror = () => {
    script.remove();
    reject(new Error('同期用ライブラリに接続できませんでした。'));
   };
   document.head.append(script);
  }).catch(error => {
   sdk = null;
   throw error;
  });
  return sdk;
 }

 async function client() {
  if (!connection) {
   const library = await loadSdk();
   connection ??= {url:projectUrl,api:library.createClient(projectUrl,publishableKey,{auth:{flowType:'pkce'}})};
  }
  return connection;
 }

 async function run(operation) {
  if (busy || currentScreen === 'locked') return;
  setBusy(true);
  status.textContent = '';
  try {
   await operation();
  } catch (error) {
   const detail = error?.message || '不明なエラー';
   status.textContent = '同期操作を完了できませんでした。' + detail;
  } finally {
   setBusy(false);
  }
 }

 function showConflicts(conflicts, context, isCard, local, remote, deletions = []) {
  if (context) pendingConflicts.set(isCard, {conflicts,context,local,remote,deletions});
  else pendingConflicts.clear();
  const boxes = [];
  for (const [card, group] of pendingConflicts) {
   if (group.deletions.length) {
    const box = node('li',''), type = card ? '名刺' : '訪問先';
    box.append(node('strong','別の端末で削除された' + type + 'です'));
    const checks = [];
    for (const record of group.deletions) {
     const label = node('label',''), check = document.createElement('input');
     check.type = 'checkbox';
     label.append(check, [record.company,record.person,record.name,record.date,record.time].filter(Boolean).join(' ') || record.id);
     box.append(label);
     checks.push([check,record.id]);
    }
    const all = node('button','すべて選択'), apply = node('button','選択した' + type + 'を削除');
    all.onclick = () => checks.forEach(([check]) => {check.checked = true});
    apply.onclick = () => {
     const selected = new Map(checks.filter(([check]) => check.checked).map(([,id]) =>
      [id,group.local.get(id).signature + ':' + group.remote.get(id).revision]));
     if (selected.size && confirm(selected.size + '件をこの端末から削除しますか？'))
      run(() => sync(card,false,{context:group.context,selected}));
    };
    box.append(all,apply);
    boxes.push(box);
   }
   for (const record of group.conflicts) {
    const device = group.local.get(record.id), cloud = group.remote.get(record.id);
    const name = record => [record.company,record.person,record.name,record.date,record.time].filter(Boolean).join(' ');
    const box = node('li', '');
    box.append(node('strong', (card ? '名刺：' : '訪問記録：') +
     (visitApp.isDayMemo(record) ? record.date + ' 当日のメモ' : name(record) || record.id)));
    for (const [choice, side, item] of [['local','この端末',device],['cloud','クラウド',cloud]]) {
     const button = node('button', side + 'を採用');
     button.type = 'button';
     button.onclick = () => run(() => sync(card,false,{context:group.context,id:record.id,
      local:device.signature,remote:cloud.signature,choice}));
     const row = node('p', side + '：' + updated(item.record) + '　' + name(item.record) + ' ');
     row.append(button);
     box.append(row);
    }
    boxes.push(box);
   }
  }
  conflictList.replaceChildren(...boxes);
  $('visitSyncReview').hidden = !boxes.length;
  if (!boxes.length && dialog.open) dialog.close();
 }

 function planMerge(local, remote, baseline, decision, marked = new Set()) {
  const pushes = [], pulls = [], conflicts = [];
  const next = new Map(baseline), deletions = [], remove = [];
  for (const [id, current] of remote) {
   const device = local.get(id);
   const previous = baseline.get(id);
   const choice = decision?.id === id && decision.local === device?.signature &&
    decision.remote === current.signature ? decision.choice : '';
   if (current.deleted) {
    if (!device) next.delete(id);
    else if (decision?.selected?.get(id) === device.signature + ':' + current.revision) {
     remove.push(id); next.delete(id);
    } else deletions.push(device.record);
    continue;
   }
   if (!device && marked.has(id)) {
    pushes.push({record:{...current.record,syncDeleted:true},revision:current.revision});
    next.delete(id);
    continue;
   }
   if (!device) {
    if (!previous) pulls.push(current.record);
    next.set(id,current.signature);
   } else if (device.signature === current.signature) {
    next.set(id,current.signature);
   } else if (current.signature === previous || (device.signature !== previous && choice === 'local')) {
    pushes.push({record:device.record,revision:current.revision});
    next.set(id,device.signature);
   } else if (device.signature === previous || choice === 'cloud') {
    pulls.push(current.record);
    next.set(id,current.signature);
   } else {
    conflicts.push(device.record);
   }
  }
  for (const [id, device] of local) {
   if (remote.has(id)) continue;
   pushes.push({record:device.record,revision:''});
   next.set(id,device.signature);
  }
  return {pushes,pulls,conflicts,next,deletions,remove};
 }

 function cardFields(record) {
  const {image,...fields} = validatedCards({format:'meishi-1',cards:[{...record,image:''}]})[0];
  return {...fields,familyName:fields.familyName || '',givenName:fields.givenName || ''};
 }

 async function signed(record, isCard) {
  const canonical = isCard ? cardFields(record) : visitApp.validateBackup([record])[0];
  const {version,...content} = canonical;
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(content)));
  const signature = Array.from(new Uint8Array(bytes),value => value.toString(16).padStart(2,'0')).join('');
  return {record:{...canonical,...(Number.isFinite(Date.parse(record.updatedAt)) ? {updatedAt:record.updatedAt} : {})},signature};
 }

 async function readRemote(api, owner, tableName, isCard) {
  const remote = new Map();
  const pageSize = 100;
  let cursor = '';
  while (true) {
   let request = api.from(tableName).select('id,revision,record').eq('owner_id',owner).order('id').limit(pageSize);
   if (cursor) request = request.gt('id',cursor);
   const {data,error} = await request;
   if (isCard && (error?.code === 'PGRST205' || error?.code === '42P01')) {
    throw new Error('Supabaseで名刺用の初期設定SQL（card-sync.sql）を実行してください。');
   }
   if (error) throw error;
   if (!data.length) return remote;
   for (const row of data) {
    if (row.id !== row.record?.id) throw new Error('クラウド側の記録IDが一致しません。');
    remote.set(row.id,row.record.syncDeleted === true ? {deleted:true,revision:row.revision} :
     {...await signed(row.record,isCard),revision:row.revision});
   }
   cursor = data.at(-1).id;
   if (data.length < pageSize) return remote;
  }
 }

 async function saveRemote(api, owner, tableName, changes) {
  const additions = changes.filter(change => !change.revision);
  for (let index = 0; index < additions.length; index += 50) {
   const rows = additions.slice(index,index+50).map(({record}) => ({owner_id:owner,id:record.id,record}));
   const {error} = await api.from(tableName).insert(rows);
   if (error) throw error;
  }
  for (const {record,revision} of changes.filter(change => change.revision)) {
   const {data,error} = await api.from(tableName).update({record,revision:crypto.randomUUID()})
    .eq('owner_id',owner).eq('id',record.id).eq('revision',revision).select('id');
   if (error) throw error;
   if (data.length !== 1) throw new Error('別の端末で更新されました。もう一度同期してください。');
  }
 }

 async function sync(isCard = false, automatic = false, decision) {
  if (!isCard && !await visitApp.flushAfterSaves()) throw new Error('未保存の訪問記録があります。');
  const label = isCard ? '名刺の文字情報' : '訪問記録・当日のメモ';
  const kind = isCard ? 'card' : 'visit';
  const historyKey = 'meishi:' + scope + ':' + kind + '-sync-history';
  const tableName = isCard ? 'meishi_cards' : 'meishi_visits';
  const {api,url} = await client();
  const {data,error} = await api.auth.getUser();
  if (error || !data?.user) throw new Error('Googleでログインしてください。');
  const user = data.user;
  const syncId = url + ':' + user.id;
  const context = kind + ':' + syncId;
  const history = readSaved(historyKey);
  if (history?.id !== syncId && automatic) return;
  if (history?.id !== syncId && !confirm((user.email || 'ログイン中のユーザー') +
       'のSupabaseへ、この端末の' + label + 'を同期しますか？')) return;
  const lock = appLock, key = appKey;
  const state = await storage.read(isCard);
  if (state.lock?.id !== lock?.id) {
   enterLocked(state.lock);
   return;
  }
  const baseline = new Map(history?.id === syncId ? history.records : []);
  const records = await storage.unpack(isCard ? state.entries : state.visits,key,kind);
  const remote = await readRemote(api,user.id,tableName,isCard);
  const eligible = isCard ? records.filter(record => remote.has(record.id) || baseline.has(record.id) ||
   editorKeys.some(key => key !== 'date' && record[key]?.trim())) : records;
  const local = new Map(await Promise.all(eligible.map(async record => [record.id,await signed(record,isCard)])));
  const marker = id => JSON.stringify([syncId,isCard,id]);
  const keys = new Set(state.deletions);
  const marked = new Set([...remote.keys()].filter(id => keys.has(marker(id))));
  const changes = planMerge(local,remote,baseline,decision?.context === context ? decision : undefined,marked);
  const latest = await storage.read(false);
  if (latest.revision !== state.revision) throw new Error('別の画面で端末の記録が更新されました。もう一度同期してください。');
  await saveRemote(api,user.id,tableName,changes.pushes);
  if (changes.pulls.length || changes.remove.length || marked.size) {
   const found = new Map(records.map(record => [record.id,record]));
   const packed = await Promise.all(changes.pulls.map(record => {
    const previous = found.get(record.id);
    const next = isCard ? {...previous,...record,image:previous?.image || ''} :
     {...record,version:record.version === previous?.version ? crypto.randomUUID() : record.version};
    return storage.pack(next,key,kind);
   }));
   await storage.write(lock,(cards,visits,prefs) => {
    const store = isCard ? cards : visits;
    for (const id of marked) prefs.delete(marker(id));
    for (const id of changes.remove) store.delete(id);
    for (const value of packed) store.put(value);
   }, {revision:state.revision,lock});
   if (isCard) {
    const updatedIds = new Set([...changes.remove,...changes.pulls.map(record => record.id)]);
    for (let index = pageHistory.length-1; index >= 0; index--) {
     if (updatedIds.has(pageHistory[index].draft?.id)) pageHistory.splice(index,1);
    }
    await refresh();
   } else await visitApp.refresh();
  }
  localStorage.setItem(historyKey,JSON.stringify({id:syncId,records:[...changes.next]}));
  showConflicts(changes.conflicts,context,isCard,local,remote,changes.deletions);
  if ((changes.conflicts.length || changes.deletions.length) && !automatic && !dialog.open) dialog.showModal();
  status.textContent = label + '：送信 ' + changes.pushes.length + '件 · 受信 ' + changes.pulls.length +
   '件 · 競合を保留 ' + changes.conflicts.length + '件';
 }

 async function refreshNow() {
  await run(async () => {
   await visitApp.refresh();
   const {api} = await client();
   if (!(await api.auth.getSession()).data?.session) {
    status.textContent = '端末内の情報を更新しました。Supabase同期にはGoogleでログインしてください。';
    return;
   }
   void visitApp.updateMapPosition();
   const kinds = [false,true].filter(card => readSaved('meishi:' + scope + ':' + (card ? 'card' : 'visit') + '-sync-history')?.id);
   if (!kinds.length) {
    status.textContent = '端末内の情報を更新しました。同期する項目を設定画面から選んでください。';
    return;
   }
   for (const card of kinds) await sync(card,false);
  });
 }

 if (panel) {
  renderAutoSyncSetting();
  autoToggle.onchange = () => {
   localStorage.setItem(autoSyncKey,autoToggle.checked ? '1' : '0');
   renderAutoSyncSetting();
  };
  locationAutoToggle.onchange = () => {
   localStorage.setItem(locationAutoKey,locationAutoToggle.checked ? '1' : '0');
   renderAutoSyncSetting();
  };
  if (headerRefresh) headerRefresh.onclick = refreshNow;
  login.onclick = () => run(async () => {
   const {api} = await client();
   const redirectTo = new URL(scope,location.origin).href;
   const {error} = await api.auth.signInWithOAuth({provider:'google',options:{redirectTo}});
   if (error) throw error;
  });
  logout.onclick = () => run(async () => {
   const {api} = await client();
   const {error} = await api.auth.signOut({scope:'local'});
   if (error) throw error;
   showConflicts([]);
   status.textContent = 'ログアウトしました。';
  });
  $('visitSyncReview').onclick = () => dialog.showModal();
  $('visitSyncLater').onclick = () => dialog.close();
  let announced = false;
  const autoSync = async () => {
   if ((!autoSyncEnabled() && !locationAutoEnabled()) || navigationBlocked() || busy || document.hidden ||
       navigator.onLine === false || dialog.open || ['editor','visitPlan','visitRecord'].includes(currentScreen)) return;
   await run(async () => {
    if (locationAutoEnabled()) void visitApp.updateMapPosition();
    if (!autoSyncEnabled()) return;
    const kinds = [false,true].filter(card => readSaved('meishi:' + scope + ':' + (card ? 'card' : 'visit') + '-sync-history')?.id);
    if (!kinds.length) return;
    const {api} = await client();
    if (!(await api.auth.getSession()).data?.session) return;
    for (const card of kinds) {
     try { await sync(card,true); }
     catch (error) { status.textContent = '自動同期：' + error.message; }
    }
    const hasConflicts = !$('visitSyncReview').hidden;
    if (hasConflicts && !announced && !dialog.open) dialog.showModal();
    announced = hasConflicts;
   });
  };
  window.addEventListener('online',autoSync);
  document.addEventListener('visibilitychange',autoSync);
  setTimeout(autoSync,1500);
  setInterval(autoSync,30000);
  synchronize.onclick = () => run(sync);
  synchronizeCards.onclick = () => run(() => sync(true));
  if (new URLSearchParams(location.search).has('code')) {
   status.textContent = 'Googleログインを確認しています。';
   client().then(async ({api}) => {
    const {data,error} = await api.auth.getSession();
    status.textContent = error || !data.session ? 'ログインを確認できませんでした。もう一度お試しください。' :
     'ログインしました。同期する項目のボタンを押してください。';
   }).catch(error => {status.textContent = error.message});
  }
 }

 return {refresh:refreshNow,autoEnabled:autoSyncEnabled,locationAutoEnabled,planMerge,markDeleted(prefs,card,id) {
  const history = readSaved('meishi:' + scope + ':' + (card ? 'card' : 'visit') + '-sync-history');
  if (history?.id) prefs.put(true, JSON.stringify([history.id,card,id]));
 },clear() {showConflicts([]); status.textContent = ''}};
})();
