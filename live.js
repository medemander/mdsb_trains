// Dritter Tab "Echtzeit": läuft NACH dem Bildfahrplan-Skript und ersetzt dort loadDay, draw und head
(() => {
// >>> Hier die /exec-URL des neuen Apps-Script-Projekts eintragen <<<
const LIVE_URL = 'https://script.google.com/macros/s/AKfycbzlUITnMdTWPG696Fjb1kMAUGEjX-YU_QNSx1zIyxcsxj_HazE7wLyUBoCtyse1MduYvQ/exec';

// ---------- Seite anpassen ----------
document.title = 'Echtzeit-Bildfahrplan MDSB';
document.querySelector('h1').textContent = document.title;
const nav = document.querySelector('body > nav');
nav.querySelectorAll('a').forEach(a => a.removeAttribute('aria-current'));
if (!nav.querySelector('a[href="live.html"]')) nav.insertAdjacentHTML('beforeend', '<a href="live.html">Echtzeit</a>');
nav.querySelector('a[href="live.html"]').setAttribute('aria-current', 'page');
document.head.insertAdjacentHTML('beforeend', `<style>
  g.t.soll polyline:not(.hit){stroke-dasharray:1 4;stroke-linecap:round}
  g.t polyline.canc:not(.hit){stroke:#ff4d4d;stroke-width:4;stroke-dasharray:8 4}
</style>`);
$('status').insertAdjacentHTML('beforebegin',
  '<p style="margin:0 0 4px;font-size:12px;color:#8a939b">Durchgezogen/gestrichelt: Echtzeit · gepunktet: nur Sollzeiten · rot: Ausfall</p>');

// ---------- Daten holen (mit Zwischenspeicher je Dateiversion) ----------
async function getJson(query, version) {
  const url = LIVE_URL + '?' + query;
  let cache, saved;
  try { cache = await caches.open('mdsb-live'); saved = await cache.match(url); } catch (e) {}
  if (saved && version && saved.headers.get('x-version') === String(version)) return saved.json();
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    const data = JSON.parse(text);
    if (data.apiError) throw new Error(data.apiError);
    try { await cache.put(url, new Response(text, { headers: { 'x-version': String(version || '') } })); } catch (e) {}
    return data;
  } catch (err) {
    if (saved) return saved.json();
    throw err;
  }
}

// ---------- Zuordnung Echtzeit <-> GTFS ----------
let daysPromise, token = 0, info = '';
const num = n => String(n).replace(/^0+/, '');

// ISO-Zeit -> Minuten ab 0 Uhr des Betriebstags (Ortszeit)
const minutes = (iso, day) => iso
  ? Math.floor((Date.parse(iso.slice(0, 16) + 'Z') - Date.parse(day + 'T00:00Z')) / 6e4) : null;

function parseTrain(train, fields, day) {
  return train.stops.map(row => {
    const s = Object.fromEntries(fields.map((f, i) => [f, row[i]]));
    return {
      eva: s.evaNumber,
      pa: minutes(s.arrivalPlanned, day), pd: minutes(s.departurePlanned, day),
      ra: minutes(s.arrivalReal, day), rd: minutes(s.departureReal, day),
      plat: s.platformPlanned, platReal: s.platformReal, canc: s.cancelled
    };
  });
}

// Abstand (Minuten) zwischen GTFS-Halt [Bahnhof, an, ab] und Sollzeiten eines Echtzeit-Halts
const gap = (h, s) => Math.min(
  s.pd === null ? Infinity : Math.abs(s.pd - h[2]),
  s.pa === null ? Infinity : Math.abs(s.pa - h[1]));

function applyLive(trips, byNumber) {
  const sameTrain = (t, stops) => t.halts.some(h => stops.some(s => gap(h, s) <= 30));
  const pairs = trips.map(t => {
    const stops = byNumber.get(num(t.num));
    return [t, stops && sameTrain(t, stops) ? stops : null];
  });

  // Bahnhofszuordnung GTFS -> EVA-Nummer aus übereinstimmenden Sollzeiten lernen
  const votes = {};
  pairs.forEach(([t, stops]) => stops && t.halts.forEach(h => stops.forEach(s => {
    if (gap(h, s) > 1) return;
    const v = votes[h[0]] || (votes[h[0]] = {});
    v[s.eva] = (v[s.eva] || 0) + 1;
  })));
  const eva = {};
  for (const [station, v] of Object.entries(votes)) eva[station] = Object.keys(v).sort((a, b) => v[b] - v[a])[0];

  pairs.forEach(([t, stops]) => {
    const found = t.halts.map(h => stops && stops.find(s => s.eva === eva[h[0]]));
    t.live = found.some(s => s && (s.ra !== null || s.rd !== null));
    let delay = 0, last = -Infinity;
    t.halts = t.halts.map((h, i) => {
      const s = found[i];
      const meta = { planArr: h[1], planDep: h[2], stop: s, estimated: false };
      let arr = h[1], dep = h[2];
      if (t.live) {
        const ra = s ? s.ra : null, rd = s ? s.rd : null;
        if (ra === null && rd === null) {
          meta.estimated = true; // letzte bekannte Verspätung fortschreiben
          arr += delay; dep += delay;
        } else {
          arr = ra !== null ? ra : rd;
          dep = rd !== null ? rd : ra;
          delay = dep - (rd !== null ? h[2] : h[1]);
        }
        arr = Math.max(arr, last);
        dep = Math.max(dep, arr);
        last = dep;
      }
      return [h[0], arr, dep, meta];
    });
  });
}

// ---------- Bestehende Funktionen erweitern ----------
const sollLoadDay = loadDay, sollDraw = draw, sollHead = head;

loadDay = async function () {
  const my = ++token;
  try {
    if (!daysPromise) {
      daysPromise = getJson('action=days').then(list => {
        const days = list.filter(d => d.date >= gtfs.start && d.date <= gtfs.end);
        if (!days.length) throw new Error('Keine Echtzeit-Dateien im Zeitraum des Fahrplans gefunden');
        $('day').replaceChildren(...days.map(d => new Option(d.date.split('-').reverse().join('.'), d.date)));
        $('day').value = days[days.length - 1].date;
        return days;
      });
    }
    const days = await daysPromise;
    const day = $('day').value;
    $('status').textContent = 'Echtzeitdaten werden geladen…';
    const data = await getJson('action=live&date=' + day, days.find(d => d.date === day).v);
    if (my !== token) return; // inzwischen wurde ein anderer Tag gewählt

    const byNumber = new Map(data.trains.filter(t => t.stops.length)
      .map(t => [num(t.number), parseTrain(t, data.fields, day)]));

    // Züge ohne Fahrzeug über einen leeren Platzhalter in die Fahrtauswahl aufnehmen
    const vehicles = sheet[day] || [];
    sheet[day] = vehicles.concat([...byNumber.keys()].map(n => ['', n]));
    info = '';
    try { sollLoadDay(); } finally { sheet[day] = vehicles; }

    dayTrips.forEach(t => t.veh = t.veh.filter(Boolean));
    colors = {};
    [...new Set(dayTrips.flatMap(t => t.veh))].sort().forEach((v, i) =>
      colors[v] = `hsl(${Math.round(i * 137.508) % 360},85%,${[62, 48, 76][i % 3]}%)`);
    applyLive(dayTrips, byNumber);

    const known = new Set(dayTrips.map(t => num(t.num)));
    const unknown = [...byNumber.keys()].filter(n => !known.has(n));
    const miss = vehicles.filter(([, n]) => !(byNum[n] || []).length).map(([v, n]) => v + ': ' + n);
    $('missSum').textContent = miss.length + ' Sheet-Einträge und ' + unknown.length + ' Echtzeit-Züge ohne GTFS-Fahrt';
    $('miss').textContent = [...miss, ...unknown.map(n => 'Echtzeit: ' + n)].join(', ');

    info = 'Stand ' + new Date(data.updated).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' }) + ' · ';
    vehicleChips();
    draw();
  } catch (e) {
    if (my === token) $('status').textContent = 'Fehler: ' + e.message;
  }
};

draw = function () {
  sollDraw();
  if (!selLines.size) return;
  const live = shownTrips.filter(t => t.live).length;
  $('status').textContent = info + $('status').textContent + ' · ' + live + ' mit Echtzeit';
  $('plot').querySelectorAll('g.t').forEach(g => {
    const t = shownTrips[g.dataset.i];
    g.classList.toggle('soll', !t.live);
    for (let k = 0; k + 1 < t.halts.length; k++) {
      const a = t.halts[k], b = t.halts[k + 1];
      if (!(a[3]?.stop?.canc || b[3]?.stop?.canc)) continue;
      g.insertAdjacentHTML('beforeend',
        `<polyline class="canc" points="${xOf(a[2])},${yOf[a[0]]} ${xOf(b[1])},${yOf[b[0]]}"/>`);
    }
  });
};

head = function (t, station) {
  const h = t.halts.find(x => x[0] === station), m = h && h[3];
  let out = sollHead(t, station);
  if (!m) return out;
  if (!t.live) return out + '<br>nur Sollzeiten';
  const s = m.stop;
  if (s?.canc) return out + '<br><b style="color:#ff4d4d">Halt fällt aus</b>';
  if (m.estimated) return out + '<br>Zeit an diesem Halt geschätzt';
  if (s.platReal || s.plat) {
    out += '<br>Gleis ' + esc(s.platReal || s.plat);
    if (s.plat && s.platReal && s.plat !== s.platReal) out += ' (statt ' + esc(s.plat) + ')';
  }
  return out;
};

// Zeiten unten im Tooltip: Soll und Ist spaltengenau untereinander
function timeTable(t, i) {
  const h = t.halts[i], m = h[3], s = m.stop;
  const hasArr = i > 0, hasDep = i < t.halts.length - 1;
  const planArr = s?.pa ?? m.planArr, planDep = s?.pd ?? m.planDep;
  const cell = text => `<td style="padding:0 3px;text-align:center">${text}</td>`;
  const part = (show, label, time, plan) => {
    if (!show) return cell('') + cell('') + cell('');
    const delay = plan === null ? '' : '(' + (time - plan >= 0 ? '+' : '') + (time - plan) + ')';
    return cell(label) + cell(clock(time)) + cell(delay);
  };
  const row = (name, arr, dep, pa, pd) => `<tr>${cell(name)}${part(hasArr, 'an', arr, pa)}` +
    `${cell(hasArr && hasDep ? '·' : '')}${part(hasDep, 'ab', dep, pd)}</tr>`;

  let rows = row('Soll:', planArr, planDep, null, null);
  if (t.live && !s?.canc) rows += row(m.estimated ? 'Ist ≈' : 'Ist:', h[1], h[2], planArr, planDep);
  return `<table style="border-collapse:collapse;margin-top:2px;font-variant-numeric:tabular-nums">${rows}</table>`;
}

hover = function (e) {
  const g = e.target.closest('g.t'), tip = $('tip');
  if (!g) { tip.style.display = 'none'; return; }
  const t = shownTrips[g.dataset.i], box = $('plot').getBoundingClientRect();
  const mx = e.clientX - box.left, my = e.clientY - box.top;
  const dist = h => Math.hypot(mx - Math.max(xOf(h[1]), Math.min(mx, xOf(h[2]))), my - yOf[h[0]]);
  const h = t.halts.reduce((best, c) => dist(c) < dist(best) ? c : best);
  // gekuppelte Züge mit anderer Zugnummer: gleicher Halt zur gleichen Zeit
  const same = shownTrips.filter(o => o === t || o.halts.some(k => k[0] === h[0] && k[1] === h[1] && k[2] === h[2]));
  tip.innerHTML = same.map(o => head(o, h[0])).join('<br>') +
    `<br>${esc(gtfs.stations[h[0]])}` + timeTable(t, t.halts.indexOf(h));
  tip.style.display = 'block';
  tip.style.left = Math.max(4, Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 4)) + 'px';
  const above = e.clientY - tip.offsetHeight - (e.pointerType === 'touch' ? 36 : 12);
  tip.style.top = (above >= 4 ? above : e.clientY + 18) + 'px';
};

// Diese Handler hängen noch an den alten Funktionen
$('plot').onpointermove = hover;
$('plot').onpointerdown = hover;
$('day').onchange = () => loadDay();
// Falls der Bildfahrplan schon geladen war (Cache), jetzt nachziehen
if (gtfs) loadDay();
})();
