// Ersetzt google.script.run durch fetch() auf die Apps-Script-Web-App
const API_URL = 'https://script.google.com/macros/s/AKfycbzDHaVrykH0fwuBXU7rcnPgcPEnBTBNUGhanwBoM2UJeET6xLpLLJNpDrXHxhTqNVSi/exec';

const ACTIONS = { getRosterJson: 'roster', getArchiveCsv: 'archive', getGtfsBase64: 'gtfs' };

async function callApi(action) {
  const res = await fetch(API_URL + '?action=' + action);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const text = await res.text();
  if (text.startsWith('{"apiError"')) throw new Error(JSON.parse(text).apiError);
  return text;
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
