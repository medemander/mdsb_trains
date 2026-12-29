// Ersetzt google.script.run durch fetch() auf die Apps-Script-Web-App
const API_URL = 'https://script.google.com/macros/s/AKfycbzDHaVrykH0fwuBXU7rcnPgcPEnBTBNUGhanwBoM2UJeET6xLpLLJNpDrXHxhTqNVSi/exec';

const ACTIONS = { getArchiveCsv: 'archive', getGtfsBase64: 'gtfs' };

// Zwischenspeicher für beide Seiten: maximales Alter in Minuten
const MAX_AGE = { archive: 5, gtfs: 360 };

async function callApi(action) {
  const url = API_URL + '?action=' + action;
  let cache, saved;
  try { cache = await caches.open('mdsb'); saved = await cache.match(url); } catch (e) {}
  if (saved && Date.now() - saved.headers.get('x-time') < MAX_AGE[action] * 60000) return saved.text();
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    if (text.startsWith('{"apiError"')) throw new Error(JSON.parse(text).apiError);
    try { await cache.put(url, new Response(text, { headers: { 'x-time': String(Date.now()) } })); } catch (e) {}
    return text;
  } catch (err) {
    if (saved) return saved.text(); // lieber alte Daten als keine
    throw err;
  }
}

function runner(ok, fail) {
  const run = {
    withSuccessHandler: fn => runner(fn, fail),
    withFailureHandler: fn => runner(ok, fn)
  };
  for (const [name, action] of Object.entries(ACTIONS)) {
    run[name] = () => { callApi(action).then(ok, fail); };
  }
  return run;
}

window.google = { script: { run: runner(() => {}, err => console.error(err)) } };
