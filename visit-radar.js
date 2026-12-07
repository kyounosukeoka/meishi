'use strict';

const visitRadar = (() => {
 const directions = [
  ['↑','北'],['↗','北東'],['→','東'],['↘','南東'],
  ['↓','南'],['↙','南西'],['←','西'],['↖','北西'],
 ];
 const radians = degrees => degrees * Math.PI / 180;
 const degrees = radians => radians * 180 / Math.PI;
 const earthKm = 6371.0088;
 const zoomFactor = 1.5;
 const minRange = .05;
 const maxRange = Math.ceil(Math.PI * earthKm);

 function parsePoint(value) {
  const coordinates = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)\s*[,、]\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)$/iu;
  const text = value.trim().normalize('NFKC');
  const pairs = [text];
  if (text.startsWith('https://')) {
   try {
    const url = new URL(text);
    if (/^(?:(?:www|maps)\.)?google\.(?:com|co\.jp)$/u.test(url.hostname)) {
     pairs.push(url.searchParams.get('query'),url.searchParams.get('q'),url.searchParams.get('ll'));
     const pin = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)(?:!|$)/u.exec(decodeURIComponent(url.pathname));
     if (pin) pairs.push(pin[1] + ',' + pin[2]);
    }
   } catch {
    return null;
   }
  }
  for (const pair of pairs) {
   const copy = pair?.normalize('NFKC') || '';
   const enclosed = [...copy.matchAll(/\(([^()]*)\)/gu)].map(match => match[1]);
   const points = [];
   for (const candidate of [copy,...enclosed]) {
    const parts = coordinates.exec(candidate.trim());
    if (!parts) continue;
    const point = visitCsv.coordinates(Number(parts[1]),Number(parts[2]));
    if (point) points.push(point);
   }
   if (points.length) return points.length === 1 ? points[0] : null;
  }
  return null;
 }

 function pointText(point) {
  return point ? point.latitude + ', ' + point.longitude : '';
 }

 function relativePosition(origin, target) {
  if (!origin || !target) return null;
  const start = radians(origin.latitude);
  const end = radians(target.latitude);
  const longitude = radians(((target.longitude - origin.longitude + 540) % 360) - 180);
  const haversine = Math.sin((end-start)/2)**2 + Math.cos(start)*Math.cos(end)*Math.sin(longitude/2)**2;
  const km = 2 * earthKm * Math.asin(Math.sqrt(Math.min(1, Math.max(0,haversine))));
  if (km < 0.001) return {km:0,bearing:0,arrow:'•',direction:'同地点'};
  const y = Math.sin(longitude) * Math.cos(end);
  const x = Math.cos(start)*Math.sin(end) - Math.sin(start)*Math.cos(end)*Math.cos(longitude);
  const bearing = (degrees(Math.atan2(y,x)) + 360) % 360;
  const [arrow,direction] = directions[Math.round(bearing/45)%8];
  return {km,bearing,arrow,direction};
 }

 function formatDistance(km) {
  return km.toFixed(km > 0 && km < 1 ? 2 : 1) + ' km';
 }

 function positionText(relative) {
  return relative.arrow + ' ' + relative.direction + ' ' + formatDistance(relative.km);
 }

 function plotPosition(relative, range) {
  const angle = radians(relative.bearing);
  const radius = 40 * relative.km / range;
  return {left:50 + radius*Math.sin(angle),top:50 - radius*Math.cos(angle)};
 }

 function labelPosition(x, y, width, height, plotWidth, plotHeight, occupied) {
  const gap = 11;
  const choices = [
   [x+gap,y-height/2],[x-gap-width,y-height/2],
   [x-width/2,y-gap-height],[x-width/2,y+gap],
   [x+gap,y-height-2],[x-gap-width,y-height-2],
   [x+gap,y+2],[x-gap-width,y+2],
  ];
  for (const [left,top] of choices) {
   const right = left + width;
   const bottom = top + height;
   if (left < 2 || right > plotWidth-2 || top < 2 || bottom > plotHeight-2) continue;
   if (occupied.some(box => left < box.right+2 && right > box.left-2 && top < box.bottom+2 && bottom > box.top-2)) continue;
   return {left,top,right,bottom};
  }
  return null;
 }

 function create({todayVisits, openVisit, redraw, locate, active}) {
  const hqKey = 'meishi:' + location.pathname.replace(/index\.html$/,'') + ':radar-headquarters';
  const hqInput = $('radarHeadquarters');
  const hqStatus = $('radarHeadquartersStatus');
  const useHqPosition = $('radarUseHeadquartersPosition');
  const panel = $('visitRadar');
  const toggle = $('showRadar');
  const basis = $('radarBasis');
  const locateButton = $('radarLocate');
  const originStatus = $('radarOriginStatus');
  const plot = $('radarPlot');
  const markers = $('radarMarkers');
  const list = $('radarDestinations');
  const scale = $('radarScale');
  const scaleControls = $('radarScaleControls');
  const zoomIn = $('radarZoomIn');
  const zoomOut = $('radarZoomOut');
  const popup = $('radarPopup');
  const popupClose = $('radarPopupClose');
  const popupDetails = $('radarPopupDetails');
  const popupCompany = $('radarPopupCompany');
  const popupTime = $('radarPopupTime');
  const popupPlace = $('radarPopupPlace');
  const popupPurpose = $('radarPopupPurpose');
  const plotted = new Map();
  let selectedId = null;
  let current = null;
  let currentState = '';
  let generation = 0;
  let manualRange = null;
  let visibleRange = .1;

  function headquarters() {
   try {
    const saved = JSON.parse(localStorage.getItem(hqKey));
    return visitCsv.coordinates(saved?.latitude,saved?.longitude);
   } catch {return null}
  }

  function origin() {
   return basis.value === 'current' ? current : headquarters();
  }

  function destination(visit) {
   return visit.destination || visit.location;
  }

  function companyName(visit) {
   const relative = relativePosition(current,destination(visit));
   return visit.company + (relative ? '（' + positionText(relative) + '）' : '');
  }

  function dot(done) {
   const marker = node('i','');
   marker.className = 'radar-dot' + (done ? ' radar-dot--done' : '');
   marker.setAttribute('aria-hidden','true');
   return marker;
  }

  function layoutLabels() {
   const width = plot.clientWidth;
   const height = plot.clientHeight;
   if (!width || !height || !plotted.size) return;
   const box = plot.getBoundingClientRect();
   const left = box.left + plot.clientLeft;
   const top = box.top + plot.clientTop;
   const occupied = Array.from(plot.querySelectorAll('.radar-direction,.radar-center'),element => {
    const rect = element.getBoundingClientRect();
    return {left:rect.left-left,top:rect.top-top,right:rect.right-left,bottom:rect.bottom-top};
   });
   const labels = Array.from(plotted.values(),({position,label}) => {
    const x = position.left*width/100;
    const y = position.top*height/100;
    occupied.push({left:x-8,top:y-8,right:x+8,bottom:y+8});
    return {x,y,label};
   });
   for (const {x,y,label} of labels) {
    const place = labelPosition(x,y,label.offsetWidth,label.offsetHeight,width,height,occupied);
    label.style.visibility = place ? 'visible' : 'hidden';
    if (!place) continue;
    label.style.left = place.left + 'px';
    label.style.top = place.top + 'px';
    occupied.push(place);
   }
  }

  function renderPopup() {
   const registration = plotted.get(selectedId);
   popup.hidden = !registration;
   popupPlace.replaceChildren();
   const address = visitPlaceLink(registration?.visit.place);
   popupPlace.hidden = !address;
   if (address) popupPlace.append(address);
   if (!registration) {
    selectedId = null;
    popupCompany.textContent = popupTime.textContent = popupPurpose.textContent = '';
    return;
   }
   const {visit,position} = registration;
   popup.className = position.top < 50 ? 'radar-popup radar-popup--bottom' : 'radar-popup';
   popupCompany.textContent = visit.company;
   popupTime.textContent = '訪問予定　' + visitCsv.scheduleLabel(visit);
   popupPurpose.textContent = '訪問予定内容　' + (visit.purpose || '未入力');
  }

  function selectMarker(id) {
   plotted.get(selectedId)?.marker.setAttribute('aria-expanded','false');
   selectedId = id;
   plotted.get(id)?.marker.setAttribute('aria-expanded','true');
   renderPopup();
   popupClose.focus();
  }

  function closePopup(restoreFocus = false) {
   const marker = plotted.get(selectedId)?.marker;
   marker?.setAttribute('aria-expanded','false');
   selectedId = null;
   renderPopup();
   if (restoreFocus) marker?.focus();
  }

  function draw() {
   const showRadar = active('visits') && !panel.hidden;
   const usingCurrent = basis.value === 'current';
   locateButton.hidden = !showRadar || !usingCurrent;
   locateButton.disabled = currentState === 'loading';
   if (!showRadar) return;
   const point = origin();
   originStatus.textContent = usingCurrent ?
    (currentState === 'loading' ? '現在地を取得しています…' :
     currentState === 'failed' ? current ? '現在地の更新に失敗しました。前回の位置で表示中です。' : '現在地を取得できませんでした。' :
     current ? '取得時刻 ' + visitCsv.asLocalInput(current.timestamp).slice(11,16) : '現在地を取得してください。') :
    point ? '' : '本社の位置は「設定 → レーダーの本社位置」で登録できます。';
   markers.replaceChildren();
   plotted.clear();
   list.replaceChildren();
   const entries = todayVisits().filter(visit => visitCsv.stage(visit) !== '中止')
    .sort(visitCsv.compareSchedule);
   const positions = entries.map(visit => ({visit, point:destination(visit)}));
   const farthest = positions.reduce((max,item) => {
    item.relative = relativePosition(point,item.point);
    return Math.max(max,item.relative?.km ?? 0);
   },0);
   const range = manualRange ?? Math.max(.1,Math.ceil(farthest * 10)/10);
   visibleRange = range;
   plot.hidden = !point;
   scaleControls.hidden = !point;
   zoomIn.disabled = range <= minRange;
   zoomOut.disabled = range >= maxRange;
   const scaleText = '外周 ' + formatDistance(range) + ' · 直線距離';
   if (scale.textContent !== scaleText) scale.textContent = scaleText;
   if (!entries.length) list.append(node('li','今日の訪問はありません。'));
   for (const item of positions) {
    const {visit,relative} = item;
    const status = visitCsv.stage(visit);
    const done = status === '訪問済み';
    const name = visit.company + (relative ? '（' + positionText(relative) + '）' : '');
    const inRange = relative && relative.km <= range;
    if (inRange) {
     const marker = node('button','');
     marker.type = 'button';
     marker.className = 'radar-point';
     const position = plotPosition(relative,range);
     marker.style.left = position.left + '%';
     marker.style.top = position.top + '%';
     marker.title = name + ' · ' + status;
     marker.setAttribute('aria-label',marker.title);
     marker.setAttribute('aria-controls','radarPopup');
     marker.setAttribute('aria-expanded',String(visit.id === selectedId));
     marker.append(dot(done));
     marker.onclick = () => selectMarker(visit.id);
     const label = node('span',visit.company);
     label.className = 'radar-company';
     label.setAttribute('aria-hidden','true');
     label.style.visibility = 'hidden';
     plotted.set(visit.id,{visit,position,marker,label});
     markers.append(marker,label);
    }
    const row = node('li','');
    row.className = 'visit-list-entry';
    const button = node('button','');
    const text = node('span','');
    const detail = !item.point ? ' · 訪問先の座標未登録' : relative && !inRange ? ' · レーダー範囲外' : '';
    text.append(node('strong',visitCsv.scheduleLabel(visit) + '　' + name),node('small',status + detail));
    button.type = 'button';
    button.append(dot(done),text);
    button.onclick = () => openVisit(visit.id);
    row.append(button);
    const address = visitPlaceLink(visit.place);
    if (address) row.append(address);
    list.append(row);
   }
   layoutLabels();
   renderPopup();
  }

  function adjustRange(factor) {
   manualRange = Math.min(maxRange,Math.max(minRange,visibleRange * factor));
   draw();
  }

  async function locateOrigin() {
   if (currentState === 'loading') return;
   const request = generation;
   currentState = 'loading';
   draw();
   const point = await locate();
   if (request !== generation) return;
   if (point) current = point;
   currentState = point ? '' : 'failed';
   if (active('visits')) redraw();
  }

  toggle.onclick = () => {
   panel.hidden = !panel.hidden;
   toggle.setAttribute('aria-expanded',String(!panel.hidden));
   if (panel.hidden) {
    manualRange = null;
    closePopup();
   }
   draw();
  };
  zoomIn.onclick = () => adjustRange(1/zoomFactor);
  zoomOut.onclick = () => adjustRange(zoomFactor);
  popupClose.onclick = () => closePopup(true);
  popupDetails.onclick = () => {
   const id = selectedId;
   closePopup();
   if (id != null) openVisit(id);
  };
  plot.onkeydown = event => {
   if (event.key === 'Escape' && !popup.hidden) {
    event.preventDefault();
    closePopup(true);
   }
  };
  window.addEventListener('resize',layoutLabels);
  basis.onchange = () => {
   redraw();
   if (basis.value === 'current' && !current) return locateOrigin();
  };
  locateButton.onclick = locateOrigin;
  $('radarHeadquartersForm').onsubmit = event => {
   event.preventDefault();
   const value = hqInput.value.trim();
   const point = parsePoint(value);
   if (value && !point) {
    hqStatus.textContent = '本社の緯度・経度を確認してください。';
    return;
   }
   try {
    if (point) localStorage.setItem(hqKey,JSON.stringify(point));
    else localStorage.removeItem(hqKey);
    hqInput.value = pointText(point);
    hqStatus.textContent = point ? '本社位置を保存しました。' : '本社位置を解除しました。';
   } catch {
    hqStatus.textContent = '本社位置を保存できませんでした。';
   }
  };
  useHqPosition.onclick = async () => {
   const request = generation;
   useHqPosition.disabled = true;
   hqStatus.textContent = '現在地を取得しています…';
   const point = await locate();
   if (request !== generation) return;
   useHqPosition.disabled = false;
   if (!active('settings')) return;
   if (point) hqInput.value = pointText(point);
   hqStatus.textContent = point ? '入力した座標を確認して保存してください。' : '現在地を取得できませんでした。';
  };

  const routeKey = hqKey + ':route-endpoints';
  function routeOverrides() {
   try {return JSON.parse(localStorage.getItem(routeKey)) || {}} catch {return {}}
  }
  function routeEndpoints() {
   const saved = routeOverrides(), hq = headquarters();
   return {start:saved.start || hq,goal:saved.goal || hq};
  }
  $('routeSettings').onsubmit = event => {
   event.preventDefault();
   const saved = {};
   for (const [key,id,label] of [['start','routeStart','スタート'],['goal','routeGoal','ゴール']]) {
    const value = $(id).value.trim();
    if (!value) continue;
    saved[key] = parsePoint(value);
    if (!saved[key]) {
     $('routeSettingsStatus').textContent = label + 'の緯度・経度を確認してください。';
     $(id).focus(); return;
    }
   }
   try {
    localStorage.setItem(routeKey,JSON.stringify(saved));
    $('routeSettingsStatus').textContent = 'スタート・ゴール位置を保存しました。';
   } catch { $('routeSettingsStatus').textContent = '位置を保存できませんでした。'; }
  };
  return {companyName,setCurrentPosition(position) {
   current = position ? visitCsv.coordinates(position.latitude,position.longitude) : null;
   if (current && position.timestamp) current.timestamp = position.timestamp;
   currentState = current ? 'ready' : '';
   draw();
  },draw,routeEndpoints,renderSettings() {
   const overrides = routeOverrides();
   $('routeStart').value = pointText(overrides.start);
   $('routeGoal').value = pointText(overrides.goal);
   $('routeSettingsStatus').textContent = '';
   hqInput.value = pointText(headquarters());
   hqStatus.textContent = '';
  },clear() {
   generation++;
   current = null;
   currentState = '';
   manualRange = null;
   panel.hidden = true;
   basis.value = 'headquarters';
   toggle.setAttribute('aria-expanded','false');
   useHqPosition.disabled = false;
   originStatus.textContent = hqStatus.textContent = hqInput.value = '';
   closePopup();
   plotted.clear();
   markers.replaceChildren();
   list.replaceChildren();
   draw();
  }};
 }

 return {parsePoint,pointText,relativePosition,plotPosition,labelPosition,create};
})();
