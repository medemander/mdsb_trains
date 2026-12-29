// Abfahrts- und Ankunftszeiten aus den GTFS-Daten in der Fahrtenübersicht
(function () {
  let gtfs = null, byNum = {};
  const clock = m => String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');

  // Fahrten mit dieser Nummer am Tag: zuerst Beginn zwischen 0 und 24 Uhr, sonst Betriebstag, Vortag, Folgetag
  function find(num, day) {
    const all = byNum[num] || [];
    const on = (t, shift) => gtfs.services[t[2]][day + shift] === '1';
    const today = [];
    for (const shift of [0, -1, 1]) for (const t of all) {
      const begin = t[3][2] + shift * 1440;
      if (on(t, shift) && begin >= 0 && begin < 1440) today.push(t);
    }
    if (today.length) return today;
    for (const shift of [0, -1, 1]) {
      const found = all.filter(t => on(t, shift));
      if (found.length) return found;
    }
    return [];
  }

  function element(cls, text) {
    const e = document.createElement('span');
    e.className = cls;
    e.textContent = text;
    return e;
  }

  function addTimes() {
    if (!gtfs || !currentView) return;
    const day = Math.round((Date.parse(currentView) - Date.parse(gtfs.start)) / 864e5);
    document.querySelectorAll('#results a.list-group-item').forEach(row => {
      if (row.querySelector('.gtfs-time')) return;
      const main = row.querySelector('.journey-main'), number = main.querySelector('.train-num');
      const trips = find(number.textContent.replace(/^0+/, ''), day);
      if (!trips.length) return;
      // bei mehreren Teilstücken: früheste Abfahrt, späteste Ankunft
      const first = trips.reduce((a, b) => b[3][2] < a[3][2] ? b : a);
      const last = trips.reduce((a, b) => b[3][b[3].length - 2] > a[3][a[3].length - 2] ? b : a);
      const dep = element('train-num journey-time gtfs-time', clock(first[3][2]));
      const arr = element('train-num journey-time gtfs-time', clock(last[3][last[3].length - 2]));
      // ohne Start/Ziel im CSV die Namen aus dem GTFS zeigen
      if (!main.querySelector('.journey-dest')) {
        main.append(element('journey-dest', gtfs.stations[first[3][0]]),
          element('journey-arrow', '→'),
          element('journey-dest', gtfs.stations[last[3][last[3].length - 3]]));
      }
      number.after(dep);
      main.append(arr);
    });
  }

  // nach jedem Neuaufbau der Liste die Zeiten ergänzen
  const render = window.renderAll;
  window.renderAll = names => { render(names); addTimes(); };

  google.script.run
    .withSuccessHandler(async b64 => {
      try {
        const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
        gtfs = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
        gtfs.trips.forEach(t => (byNum[t[0]] || (byNum[t[0]] = [])).push(t));
        addTimes();
      } catch (e) { console.warn('GTFS-Zeiten nicht lesbar:', e); }
    })
    .withFailureHandler(e => console.warn('GTFS-Zeiten nicht verfügbar:', e.message))
    .getGtfsBase64();
})();
