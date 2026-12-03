(() => {
  const key = 'stockroom.buerostandort.v1';
  const modeKey = 'stockroom.farbschema.v1';
  const radians = Math.PI / 180;
  const system = matchMedia('(prefers-color-scheme: dark)');
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  const reference = window.STOCKROOM_ZONE_POINTS[zone];
  const valid = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) &&
    Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;
  let office;
  let mode = 'auto';
  try { office = JSON.parse(localStorage.getItem(key)); } catch (_) { /* Kein Standort gespeichert. */ }
  try { mode = localStorage.getItem(modeKey) || 'auto'; } catch (_) { /* Automatik verwenden. */ }

  // NOAA General Solar Position Calculations; UTC vermeidet Sprünge bei der Zeitumstellung.
  function night(date, [latitude, longitude]) {
    const year = date.getUTCFullYear(), start = Date.UTC(year, 0, 1);
    const minutes = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
    const days = (Date.UTC(year + 1, 0, 1) - start) / 86400000;
    const gamma = 2 * Math.PI / days * ((date.getTime() - start) / 86400000 - 0.5);
    const cos = Math.cos, sin = Math.sin;
    const equation = 229.18 * (0.000075 + 0.001868*cos(gamma) - 0.032077*sin(gamma) - 0.014615*cos(2*gamma) - 0.040849*sin(2*gamma));
    const declination = 0.006918 - 0.399912*cos(gamma) + 0.070257*sin(gamma) - 0.006758*cos(2*gamma)
      + 0.000907*sin(2*gamma) - 0.002697*cos(3*gamma) + 0.00148*sin(3*gamma);
    const hourAngle = ((minutes + equation + 4 * longitude) / 4 - 180) * radians;
    const lat = latitude * radians;
    return sin(lat)*sin(declination) + cos(lat)*cos(declination)*cos(hourAngle) < sin(-0.833*radians);
  }
  function apply() {
    const location = valid(office) ? office : reference;
    const automatic = valid(location) ? night(new Date(), location) : system.matches;
    const dark = mode === 'dark' || (mode !== 'light' && automatic);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }
  apply();
  setInterval(apply, 30000);
  document.addEventListener('visibilitychange', apply);
  window.addEventListener('focus', apply);
  system.addEventListener('change', apply);
  window.StockroomTheme = {
    settings(modal) {
      const current = valid(office) ? office : reference || [];
      const city = zone.split('/').pop().replace(/_/g, ' ');
      modal({ title: 'Darstellung', direct: true, submit: 'Speichern',
        body: `<div class="field"><label for="themeMode">Farbschema</label><select id="themeMode" name="mode">
          <option value="auto">Automatisch nach Sonnenstand</option><option value="light">Hell</option><option value="dark">Dunkel</option></select></div>
          <div id="solarSettings"><div class="field"><label for="solarSource">Standort des Lager-PCs</label><select id="solarSource" name="source">
          <option value="zone">Zeitzone${reference ? ' · ' + city + ' (Näherung)' : ' · Windows-Farbschema'}</option>
          <option value="office">Bürostandort</option></select></div>
          <div class="row2" id="solarCoords">
            <div class="field"><label for="solarLat">Breitengrad</label><input id="solarLat" name="lat" type="number" step="any" min="-90" max="90"></div>
            <div class="field"><label for="solarLon">Längengrad</label><input id="solarLon" name="lon" type="number" step="any" min="-180" max="180"></div>
          </div><button type="button" class="btn" id="solarLocate">Bürostandort ermitteln</button>
          <p class="solar-status" role="status" id="solarStatus"></p></div>`,
        onOpen(form) {
          const {source,lat,lon} = form.elements;
          form.elements.mode.value = mode;
          source.value = valid(office) ? 'office' : 'zone';
          lat.value = current[0] ?? ''; lon.value = current[1] ?? '';
          const sync = () => {
            form.querySelector('#solarSettings').hidden = form.elements.mode.value !== 'auto';
            form.querySelector('#solarCoords').hidden = source.value !== 'office';
          };
          sync(); source.onchange = sync; form.elements.mode.onchange = sync;
          const status = form.querySelector('#solarStatus');
          const button = form.querySelector('#solarLocate');
          button.onclick = () => {
            source.value = 'office'; sync();
            if (!navigator.geolocation) { status.textContent = 'Bitte die Koordinaten des Büros eintragen.'; return; }
            button.disabled = true; status.textContent = 'Standort wird ermittelt …';
            navigator.geolocation.getCurrentPosition(p => {
              lat.value = p.coords.latitude.toFixed(3); lon.value = p.coords.longitude.toFixed(3);
              button.disabled = false; status.textContent = 'Standort gefunden. Mit „Speichern“ übernehmen.';
            }, () => {
              button.disabled = false; status.textContent = 'Standort nicht verfügbar. Bitte Bürokoordinaten eintragen oder die Zeitzone wählen.';
            }, {timeout: 10000, maximumAge: 300000});
          };
        },
        onSubmit(values, form) {
          const point = [form.elements.lat.valueAsNumber, form.elements.lon.valueAsNumber];
          if (values.mode === 'auto') {
            if (values.source === 'office' && !valid(point)) throw 'Bitte gültige Bürokoordinaten eintragen.';
            if (values.source === 'office') localStorage.setItem(key, JSON.stringify(point));
            else localStorage.removeItem(key);
            office = values.source === 'office' ? point : null;
          }
          localStorage.setItem(modeKey, values.mode);
          mode = values.mode; apply();
        },
      });
    },
  };
})();
