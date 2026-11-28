'use strict';

const visitGeocode = (() => {
 const base = 'https://japanese-addresses-v2.geoloniamaps.com/api/ja';
 const digits = '〇一二三四五六七八九';

 function addressKey(value) {
  return value.normalize('NFKC').replace(/\s+/gu, '').replace(/[‐‑‒–—−]/gu, '-')
   .replace(/[〇零一二三四五六七八九十百千]+(?=丁目|条)/gu, kanji => {
    const units = {十:10, 百:100, 千:1000};
    let number = 0;
    let digit = 0;
    for (const char of kanji) {
     if (units[char]) {
      number += (digit || 1) * units[char];
      digit = 0;
     } else {
      digit = digit * 10 + digits.indexOf(char === '零' ? '〇' : char);
     }
    }
    return String(number + digit);
   });
 }

 async function readData(path, signal) {
  const response = await fetch(base + path, {signal, credentials:'omit', referrerPolicy:'no-referrer'});
  if (!response.ok) throw new Error('住所データを読み込めませんでした。');
  const {data} = await response.json();
  if (!Array.isArray(data)) throw new Error('住所データの形式が変わりました。');
  return data;
 }

 function findCity(prefectures, address) {
  const matches = [];
  for (const {pref,cities} of prefectures) {
   for (const {city,ward} of cities) {
    const name = city + (ward || '');
    const prefixed = addressKey(pref + name);
    const omitted = addressKey(name);
    const wardOnly = ward && addressKey(ward);
    const prefix = [prefixed,omitted,wardOnly].find(key => key && address.startsWith(key));
    if (prefix) matches.push({pref, name, prefix});
   }
  }
  matches.sort((a,b) => b.prefix.length - a.prefix.length);
  if (!matches.length || matches[0].prefix.length === matches[1]?.prefix.length) return null;
  return matches[0];
 }

 function findTown(towns, address) {
  const matches = [];
  for (const {oaza_cho,chome,koaza,point} of towns) {
   const key = addressKey([oaza_cho,chome,koaza].join(''));
   if (!key) continue;
   const numericChome = key.replace(/(\d+)丁目$/u, '$1');
   const fullMatch = address.startsWith(key) && (chome || /^(?:\d|$)/u.test(address.slice(key.length)));
   const shortMatch = numericChome !== key && address.startsWith(numericChome) &&
    /^(?:-|$)/u.test(address.slice(numericChome.length));
   if (fullMatch || shortMatch) matches.push({length:fullMatch ? key.length : numericChome.length, point});
  }
  matches.sort((a,b) => b.length - a.length);
  const best = matches[0];
  if (!best?.point || matches[1]?.length === best.length) return null;
  const [longitude,latitude] = best.point;
  return visitCsv.coordinates(latitude,longitude);
 }

 async function locate(value, signal) {
  const address = addressKey(value).replace(/^(?:〒?\d{3}-?\d{4}|〒)/u, '');
  if (!address) return null;
  const city = findCity(await readData('.json', signal), address);
  const town = city && address.slice(city.prefix.length);
  if (!town) return null;
  // Only paths from the public municipality index are requested. Match the street on-device.
  const path = '/' + encodeURIComponent(city.pref) + '/' + encodeURIComponent(city.name) + '.json';
  return findTown(await readData(path, signal), town);
 }

 return {locate};
})();
