import { Protocol } from 'https://cdn.jsdelivr.net/npm/pmtiles@4.3.0/+esm';
import { buildEsriStyle, BASEMAPS } from './esri-style.js';

{
  const $ = (id) => document.getElementById(id);
  const DATA = new URL('data/', location.href).href;
  const SRC = { source: 'massing', sourceLayer: 'buildings' };
  // Height ramp (metres): low-rise warm sand → mid-rise orange/red → towers deep violet.
  const RAMP = [[0, '#f3ead7'], [8, '#f6cf7a'], [20, '#f08d4f'], [45, '#d6475d'], [90, '#9b2b86'], [160, '#4b2a8f'], [300, '#1b1f5e']];
  const PLAIN = '#d8d2c6';
  const MATCHED = '#12a17a';
  // Green roof: red = none, amber → yellow → green → dark green as area grows.
  const GR_NONE = '#d32f2f';
  const GR_COLOURS = ['#f39c34', '#f2df4b', '#3f9b3a', '#0b4a1c'];
  const grBreaks = () => {
    const b = state.meta?.green_roofs?.breaks_m2;
    return Array.isArray(b) && b.length === 4 ? b : [10, 300, 1500, 5000];
  };
  const UNMATCHED = '#c9c3b8';
  const CITY = [-79.6393, 43.581, -79.1152, 43.8555];
  const PLACES = [
    { k: 'Downtown', c: [-79.3832, 43.6495], z: 15.4, p: 62, b: -20 },
    { k: 'Waterfront', c: [-79.3871, 43.6405], z: 15.3, p: 65, b: 15 },
    { k: 'Yonge–Eglinton', c: [-79.3985, 43.7066], z: 15.6, p: 60, b: -30 },
    { k: 'North York Centre', c: [-79.4129, 43.768], z: 15.3, p: 60, b: -15 },
    { k: 'Scarborough Centre', c: [-79.2578, 43.7756], z: 15.4, p: 60, b: 20 },
    { k: 'Etobicoke Centre', c: [-79.53, 43.644], z: 15.2, p: 60, b: -10 },
    { k: 'Whole city', bbox: CITY },
  ];

  // ?basemap=osm (or osm.html) gives a page with just that basemap; otherwise all basemaps are offered.
  const only = new URLSearchParams(location.search).get('basemap');
  const CATALOG = only && BASEMAPS[only] ? { [only]: BASEMAPS[only] } : BASEMAPS;
  const store = {
    get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  };
  const state = {
    basemap: (only && CATALOG[only]) ? only : (CATALOG[store.get('twin.basemap')] ? store.get('twin.basemap') : 'lightgrey'),
    colour: 'height',
    minH: 0,
    opacity: 0.92,
    hover: null,
    sel: null,
    meta: null,
  };

  // ---------- small UI helpers ----------
  let toastTimer;
  function toast(msg, ms = 3500) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = !msg;
    clearTimeout(toastTimer);
    if (msg && ms) toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }
  const fmt = (n, d = 0) => (n == null || Number.isNaN(+n) ? '–' : (+n).toLocaleString('en-CA', { maximumFractionDigits: d, minimumFractionDigits: d }));
  const el = (tag, text) => { const e = document.createElement(tag); if (text != null) e.textContent = String(text); return e; };

  // ---------- style ----------
  function colourExpr() {
    const base = state.colour === 'height'
      ? ['interpolate', ['linear'], ['coalesce', ['get', 'h'], 0], ...RAMP.flat()]
      : state.colour === 'address'
        ? ['case', ['>', ['coalesce', ['get', 'a'], 0], 0], MATCHED, UNMATCHED]
        : state.colour === 'greenroof'
          ? ['case', ['>', ['coalesce', ['get', 'gr'], 0], 0],
            ['interpolate', ['linear'], ['get', 'gr'], ...grBreaks().flatMap((b, i) => [b, GR_COLOURS[i]])],
            GR_NONE]
          : PLAIN;
    return ['case',
      ['boolean', ['feature-state', 'sel'], false], '#00b3ff',
      ['boolean', ['feature-state', 'hover'], false], '#ffe14d',
      base];
  }
  const H = ['coalesce', ['get', 'h'], 0];
  const A = ['coalesce', ['get', 'a'], 0];
  const G = ['coalesce', ['get', 'gr'], 0];
  const inRange = (x, lo, hi) => (hi == null ? ['>=', x, lo] : ['all', ['>=', x, lo], ['<', x, hi]]);
  let picked = null; // chart bar the map is filtered to: { mode, i, filter, label }
  const filterExpr = () => {
    const base = ['>=', H, state.minH];
    return picked && picked.mode === state.colour && picked.filter ? ['all', base, picked.filter] : base;
  };

  async function styleFor(key) {
    const def = CATALOG[key];
    let s;
    try {
      s = await buildEsriStyle(def.layers);
    } catch (err) {
      console.error(err);
      toast('Couldn’t reach the basemap service, so buildings are shown on a plain background.', 6000);
      s = { version: 8, sources: {}, layers: [] };
    }
    s.layers.unshift({ id: 'bg', type: 'background', paint: { 'background-color': def.dark ? '#1b1f27' : '#eceef0' } });
    s.sources.massing = {
      type: 'vector',
      url: `pmtiles://${DATA}massing.pmtiles`,
      promoteId: 'id',
      attribution: '3D Massing © <a href="https://open.toronto.ca/dataset/3d-massing/">City of Toronto</a> (OGL – Toronto)',
    };
    const bldg = {
      id: 'bldg',
      type: 'fill-extrusion',
      ...{ source: SRC.source, 'source-layer': SRC.sourceLayer },
      minzoom: 11,
      filter: filterExpr(),
      paint: {
        'fill-extrusion-color': colourExpr(),
        'fill-extrusion-height': ['coalesce', ['get', 'h'], 0],
        'fill-extrusion-base': 0,
        'fill-extrusion-opacity': state.opacity,
        'fill-extrusion-vertical-gradient': true,
      },
    };
    // Buildings sit under the basemap's labels so street names stay readable.
    const firstLabel = s.layers.findIndex((l) => l.type === 'symbol');
    // Footprint outline of the selected building, drawn on top so it shows in 2D and through neighbours in 3D.
    const selLine = {
      id: 'bldg-sel',
      type: 'line',
      source: SRC.source,
      'source-layer': SRC.sourceLayer,
      minzoom: 11,
      filter: ['==', ['get', 'id'], state.sel ?? -1],
      paint: { 'line-color': '#00b3ff', 'line-width': 3 },
    };
    s.layers.splice(firstLabel < 0 ? s.layers.length : firstLabel, 0, bldg, selLine);
    s.light = { anchor: 'viewport', color: '#ffffff', intensity: def.dark ? 0.32 : 0.45, position: [1.3, 205, 35] };
    delete s.attribution;
    return s;
  }

  // ---------- map ----------
  const protocol = new Protocol();
  maplibregl.addProtocol('pmtiles', protocol.tile);

  const map = new maplibregl.Map({
    container: 'map',
    style: await styleFor(state.basemap),
    center: [-79.3832, 43.6495],
    zoom: 15.2,
    pitch: 62,
    bearing: -20,
    maxPitch: 80,
    minZoom: 8,
    hash: true,
    attributionControl: false,
    canvasContextAttributes: { antialias: true },
  });
  map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
  map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');

  class PitchToggle {
    onAdd(m) {
      const c = el('div');
      c.className = 'maplibregl-ctrl maplibregl-ctrl-group';
      const b = el('button');
      b.type = 'button';
      b.title = 'Switch between flat 2D and tilted 3D';
      b.style.fontWeight = '800';
      const label = () => { b.textContent = m.getPitch() > 5 ? '2D' : '3D'; };
      b.addEventListener('click', () => {
        const flat = m.getPitch() > 5;
        m.easeTo({ pitch: flat ? 0 : 60, bearing: flat ? 0 : (m.getBearing() || -20), duration: 700 });
      });
      m.on('pitchend', label);
      label();
      c.append(b);
      return c;
    }
    onRemove() {}
  }
  map.addControl(new PitchToggle(), 'top-right');

  // ---------- hover + select ----------
  function setState(id, key, on) {
    if (id == null) return;
    try { map.setFeatureState({ ...SRC, id }, { [key]: on }); } catch { /* source not ready during style swap */ }
  }
  map.on('mousemove', 'bldg', (e) => {
    const id = e.features[0]?.id;
    if (id === state.hover) return;
    setState(state.hover, 'hover', false);
    state.hover = id;
    setState(id, 'hover', true);
    map.getCanvas().style.cursor = 'pointer';
  });
  map.on('mouseleave', 'bldg', () => {
    setState(state.hover, 'hover', false);
    state.hover = null;
    map.getCanvas().style.cursor = '';
  });
  map.on('click', 'bldg', (e) => select(e.features[0]));

  const shardCache = new Map();
  function shard(id) {
    const n = state.meta?.shards || 1024;
    const k = String(id % n).padStart(4, '0');
    if (!shardCache.has(k)) {
      shardCache.set(k, fetch(`${DATA}attrs/${k}.json`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})));
    }
    return shardCache.get(k);
  }

  const NAME_KEYS = ['NAME', 'BLDG_NAME', 'BUILDING_NAME', 'ADDRESS', 'ADDRESS_FULL', 'LINEAR_NAME_FULL'];
  async function select(f) {
    if (!f) return;
    setState(state.sel, 'sel', false);
    state.sel = f.id;
    setState(f.id, 'sel', true);
    if (map.getLayer('bldg-sel')) map.setFilter('bldg-sel', ['==', ['get', 'id'], f.id]);

    const p = f.properties || {};
    $('info').hidden = false;
    $('iTitle').textContent = `Building part #${f.id}`;
    $('iSub').textContent = 'Loading attributes…';
    $('iH').textContent = fmt(p.h, 1);
    $('iA').textContent = '–';
    $('iR').textContent = p.g != null ? fmt(+p.g + +p.h, 1) : '–';
    const rows = $('iRows');
    rows.replaceChildren();
    $('iAddr').replaceChildren();
    $('iGreen').replaceChildren();

    const rec = (await shard(f.id))[f.id];
    if (state.sel !== f.id) return; // user clicked something else meanwhile
    if (!rec) { $('iSub').textContent = 'No attribute record found for this part.'; return; }
    const upper = Object.fromEntries(Object.keys(rec).map((k) => [k.toUpperCase(), k]));
    const nameKey = NAME_KEYS.map((k) => upper[k]).find((k) => k && rec[k]);
    const addrs = rec._addresses || [];
    const firstPlace = addrs.find((a) => a.p)?.p;
    const title = (nameKey && rec[nameKey]) || firstPlace?.split(/[;|]/)[0] || addrs[0]?.a;
    if (title) $('iTitle').textContent = title;
    const subAddr = addrs[0] && addrs[0].a !== title ? addrs[0].a : null;
    $('iSub').textContent = subAddr || `${fmt(rec._lat, 5)}, ${fmt(rec._lon, 5)}${rec._source_id != null ? ` · City id ${rec._source_id}` : ''}`;
    renderGreenRoof(rec);
    renderAddresses(rec);
    $('iH').textContent = fmt(rec._height_m, 1);
    $('iA').textContent = fmt(rec._footprint_m2, 0);
    $('iR').textContent = rec._roof_m_asl != null ? fmt(rec._roof_m_asl, 1) : '–';
    state.selRec = rec;
    for (const [k, v] of Object.entries(rec)) {
      if (k.startsWith('_')) continue;
      const tr = el('tr');
      tr.append(el('td', k), el('td', typeof v === 'object' ? JSON.stringify(v) : v));
      rows.append(tr);
    }
  }
  function renderGreenRoof(rec) {
    const box = $('iGreen');
    const area = rec._green_roof_m2;
    const permits = rec._green_roofs || [];
    const head = el('div');
    head.className = 'gr-head';
    const dot = el('i');
    const b = grBreaks();
    const k = area > 0 ? b.reduce((acc, v, j) => (area >= v ? j : acc), 0) : -1;
    dot.style.background = k < 0 ? GR_NONE : GR_COLOURS[k];
    const txt = el('div');
    txt.append(el('b', area > 0 ? `${fmt(area, 0)} m²` : 'No green roof'),
      el('small', area > 0 ? 'green roof area (largest permit)' : permits.length ? 'permit on record, but 0 m² of green roof' : 'no green roof permit found for this building'));
    head.append(dot, txt);
    const h = el('h4', 'Green roof');
    const ul = el('ul');
    for (const p of permits.slice(0, 6)) {
      const li = el('li', `Permit ${p.permit}${p.revision ? ` rev ${p.revision}` : ''}: ${fmt(p.area_m2, 0)} m²`);
      const bits = [p.status, p.permit_type, p.structure, p.issued && `issued ${p.issued.slice(0, 10)}`,
        p.completed && `completed ${p.completed.slice(0, 10)}`, p.variation_m2 > 0 && `variance ${fmt(p.variation_m2, 0)} m²`,
        p.eco_roof === 'True' && 'Eco-Roof incentive', p.address, p.match === 'loose' && 'address matched without street type'];
      li.append(el('small', bits.filter(Boolean).join(' · ')));
      if (p.description) li.append(el('small', p.description));
      ul.append(li);
    }
    if (permits.length > 6) ul.append(el('li', `+ ${permits.length - 6} more permits`));
    box.replaceChildren(h, head, ul);
  }

  function renderAddresses(rec) {
    const box = $('iAddr');
    const list = rec._addresses || [];
    const total = rec._address_count || list.length;
    const h = el('h4', total ? `${total} address${total === 1 ? '' : 'es'} (City Address Points)` : 'No address point matched to this part');
    const ul = el('ul');
    for (const a of list.slice(0, 25)) {
      const li = el('li', a.a || '(no street address)');
      const bits = [a.p, a.w && `Ward: ${a.w}`, a.c, a.m === 'near' ? `nearest part, ${fmt(a.d, 0)} m away` : null, a.id != null && `point ${a.id}`];
      li.append(el('small', bits.filter(Boolean).join(' · ')));
      ul.append(li);
    }
    if (total > 25) ul.append(el('li', `+ ${fmt(total - 25)} more`));
    box.replaceChildren(h, ul);
  }

  $('close').addEventListener('click', () => {
    $('info').hidden = true;
    setState(state.sel, 'sel', false);
    state.sel = null;
    if (map.getLayer('bldg-sel')) map.setFilter('bldg-sel', ['==', ['get', 'id'], -1]);
  });
  $('zoomTo').addEventListener('click', () => {
    const r = state.selRec;
    if (r && state.sel != null) map.flyTo({ center: [r._lon, r._lat], zoom: 17.6, pitch: 60, essential: true });
  });
  $('copyId').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(String(state.sel)); toast('Building id copied', 1500); } catch { toast(`Building id: ${state.sel}`); }
  });

  // ---------- controls ----------
  function pressed(container, value) {
    for (const b of container.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === value));
  }

  const bm = $('basemaps');
  $('bmSec').hidden = Object.keys(CATALOG).length < 2;
  $('bmCredit').textContent = CATALOG[state.basemap].credit || '';
  if (only === 'osm') document.title = 'Toronto 3D massing on OpenStreetMap';
  for (const [k, d] of Object.entries(CATALOG)) {
    const b = el('button', d.label);
    b.dataset.v = k;
    bm.append(b);
  }
  pressed(bm, state.basemap);
  bm.addEventListener('click', async (e) => {
    const k = e.target.closest('button')?.dataset.v;
    if (!k || k === state.basemap) return;
    state.basemap = k;
    store.set('twin.basemap', k);
    pressed(bm, k);
    $('bmCredit').textContent = CATALOG[k].credit || '';
    map.setStyle(await styleFor(k), { diff: false });
    map.once('idle', () => { setState(state.sel, 'sel', true); });
  });

  function legend() {
    const wrap = $('legendWrap');
    wrap.hidden = state.colour === 'plain';
    if (state.colour === 'greenroof') {
      const b = grBreaks();
      const sw = el('div');
      sw.className = 'sw';
      const none = el('span', 'No green roof');
      const i = el('i');
      i.style.background = GR_NONE;
      none.prepend(i);
      sw.append(none);
      const lg = el('div');
      lg.className = 'legend';
      lg.replaceChildren(...GR_COLOURS.map((c) => { const s = el('span'); s.style.background = c; return s; }));
      const ticks = el('div');
      ticks.className = 'ticks';
      ticks.replaceChildren(...b.map((v, k) => el('span', `${fmt(v)}${k === b.length - 1 ? '+ m²' : ''}`)));
      const g = state.meta?.green_roofs;
      const note = el('p', g ? `Green roof area from building permits. ${fmt(g.buildings_with_green_roof)} buildings have one, out of ${fmt(g.permits)} permits; ${fmt(g.matched_exact + g.matched_loose)} permits matched a building.` : 'Green roof area from building permits.');
      note.className = 'note';
      wrap.replaceChildren(sw, lg, ticks, note);
      return;
    }
    if (state.colour === 'address') {
      const sw = el('div');
      sw.className = 'sw';
      for (const [c, t] of [[MATCHED, 'Has an address'], [UNMATCHED, 'No address matched']]) {
        const sp = el('span', t);
        const i = el('i');
        i.style.background = c;
        sp.prepend(i);
        sw.append(sp);
      }
      wrap.replaceChildren(sw);
      return;
    }
    const lg = el('div');
    lg.className = 'legend';
    lg.replaceChildren(...RAMP.map(([, c]) => { const s = el('span'); s.style.background = c; return s; }));
    const ticks = el('div');
    ticks.className = 'ticks';
    ticks.replaceChildren(...RAMP.map(([v], i) => el('span', i === RAMP.length - 1 ? `${v}+ m` : v)));
    wrap.replaceChildren(lg, ticks);
  }
  legend();
  $('colour').addEventListener('click', (e) => {
    const v = e.target.closest('button')?.dataset.v;
    if (!v) return;
    state.colour = v;
    pressed($('colour'), v);
    legend();
    map.setPaintProperty('bldg', 'fill-extrusion-color', colourExpr());
    picked = null;
    map.setFilter('bldg', filterExpr());
    renderChart();
  });

  // ---------- buildings-per-colour chart (counts for the whole city, from the build) ----------
  function bandsFor(mode) {
    const c = state.meta?.charts;
    if (!c) return null;
    if (mode === 'height' && c.height) {
      const e = c.height.edges;
      return e.map((lo, i) => ({
        label: i < e.length - 1 ? `${lo}–${e[i + 1]} m` : `${lo} m and up`,
        colour: (RAMP[i] || RAMP[RAMP.length - 1])[1],
        n: c.height.buildings[i], parts: c.height.parts[i],
        filter: inRange(H, lo, e[i + 1]),
      }));
    }
    if (mode === 'address' && c.address) {
      return [
        { label: 'Has an address', colour: MATCHED, n: c.address.buildings[0], parts: c.address.parts[0], filter: ['>', A, 0] },
        { label: 'No address', colour: UNMATCHED, n: c.address.buildings[1], parts: c.address.parts[1], filter: ['<=', A, 0] },
      ];
    }
    if (mode === 'greenroof' && c.greenroof) {
      const e = c.greenroof.edges;
      return [
        { label: 'No green roof', colour: GR_NONE, n: c.greenroof.buildings[0], parts: c.greenroof.parts[0], filter: ['<=', G, 0] },
        ...e.map((lo, i) => ({
          label: i < e.length - 1 ? `${fmt(lo)}–${fmt(e[i + 1])} m²` : `${fmt(lo)}+ m²`,
          colour: GR_COLOURS[i],
          n: c.greenroof.buildings[i + 1], parts: c.greenroof.parts[i + 1],
          filter: inRange(G, lo, e[i + 1]),
        })),
      ];
    }
    if (mode === 'plain') {
      return [{ label: 'All buildings', colour: PLAIN, n: c.total_buildings, parts: c.total_parts, filter: null }];
    }
    return null;
  }

  let bands = [];
  function renderChart() {
    const box = $('chart');
    bands = bandsFor(state.colour) || [];
    box.hidden = !bands.length;
    if (!bands.length) return;
    const total = bands.reduce((s, b) => s + b.n, 0);
    // One dominant band (e.g. 'No green roof', '0–8 m') would flatten the rest to slivers.
    // If it is over 3x the next biggest, draw it cut short with a visible break and scale the others to each other.
    const sorted = bands.map((b) => b.n).sort((a, b) => b - a);
    const cut = sorted.length > 1 && sorted[1] > 0 && sorted[0] > 3 * sorted[1];
    const max = Math.max(cut ? sorted[1] * 1.25 : sorted[0], 1);
    $('chartTitle').textContent = `Buildings per colour (${fmt(total)} buildings)`;
    $('bars').replaceChildren(...bands.map((b, i) => {
      const row = el('button');
      row.type = 'button';
      row.className = 'bar';
      row.dataset.i = i;
      row.setAttribute('aria-pressed', String(!!picked && picked.i === i));
      row.setAttribute('aria-label', `${b.label}: ${fmt(b.n)} buildings, ${fmt((100 * b.n) / Math.max(1, total), 1)}%`);
      const tr = el('span');
      tr.className = 'tr';
      const f = el('span');
      f.className = 'f';
      f.style.background = b.colour;
      const isCut = cut && b.n === sorted[0];
      f.style.width = `${b.n ? (isCut ? 100 : Math.max(1, (100 * b.n) / max)) : 0}%`;
      if (isCut) { f.classList.add('cut'); row.title = 'Bar shortened so the smaller bars stay readable'; }
      tr.append(f);
      const n = el('span', fmt(b.n));
      n.className = 'n';
      row.append(el('span', b.label), tr, n);
      return row;
    }));
    box.classList.toggle('filtered', !!picked);
    const note = $('chartNote');
    if (picked) {
      note.replaceChildren(el('span', `Map shows only: ${picked.label}`));
      const all = el('button', 'Show all');
      all.type = 'button';
      all.addEventListener('click', () => pick(null));
      note.append(all);
    } else {
      note.textContent = state.colour === 'plain' ? ''
        : `${cut ? 'The longest bar is cut short (⫽) so the others stay readable; counts are exact. ' : ''}Select a bar to show only those buildings on the map.`;
    }
  }

  function pick(i) {
    const b = i == null ? null : bands[i];
    picked = !b || (picked && picked.i === i) || !b.filter ? null : { mode: state.colour, i, filter: b.filter, label: b.label };
    map.setFilter('bldg', filterExpr());
    renderChart();
    $('tip').hidden = true;
  }

  function showTip(row) {
    const b = bands[row?.dataset.i];
    const tip = $('tip');
    if (!b) { tip.hidden = true; return; }
    const total = bands.reduce((s, x) => s + x.n, 0);
    tip.replaceChildren(
      el('div', `${b.label}: ${fmt(b.n)} buildings (${fmt((100 * b.n) / Math.max(1, total), 1)}%)`),
      el('div', `${fmt(b.parts)} massing parts${b.filter ? ' · select to show only these' : ''}`),
      ...(row.querySelector('.cut') ? [el('div', 'Bar cut short to fit; the count is exact')] : []));
    tip.hidden = false;
    tip.style.top = `${row.offsetTop - tip.offsetHeight - 4}px`;
  }
  $('bars').addEventListener('click', (e) => { const r = e.target.closest('.bar'); if (r) pick(+r.dataset.i); });
  $('bars').addEventListener('pointerover', (e) => showTip(e.target.closest('.bar')));
  $('bars').addEventListener('pointerleave', () => { $('tip').hidden = true; });
  $('bars').addEventListener('focusin', (e) => showTip(e.target.closest('.bar')));
  $('bars').addEventListener('focusout', () => { $('tip').hidden = true; });

  $('minH').addEventListener('input', (e) => {
    state.minH = +e.target.value;
    $('minHv').textContent = `${state.minH} m`;
    map.setFilter('bldg', filterExpr());
  });
  $('op').addEventListener('input', (e) => {
    state.opacity = +e.target.value / 100;
    $('opv').textContent = `${e.target.value}%`;
    map.setPaintProperty('bldg', 'fill-extrusion-opacity', state.opacity);
  });

  function renderPlaces() {
    const list = [...PLACES];
    if (state.meta?.tallest) {
      const t = state.meta.tallest;
      list.splice(list.length - 1, 0, { k: `Tallest (${fmt(t.h)} m)`, c: [t.lon, t.lat], z: 16.2, p: 70, b: 0, id: t.id });
    }
    const box = $('places');
    box.replaceChildren(...list.map((p, i) => { const b = el('button', p.k); b.dataset.i = i; return b; }));
    box.onclick = (e) => {
      const p = list[e.target.closest('button')?.dataset.i];
      if (!p) return;
      if (p.bbox) map.fitBounds(p.bbox, { pitch: 45, bearing: -17, padding: 40 });
      else map.flyTo({ center: p.c, zoom: p.z, pitch: p.p, bearing: p.b, essential: true });
      if (matchMedia('(max-width:640px)').matches) fold(true);
    };
  }
  renderPlaces();

  function fold(close) {
    const p = $('panel');
    p.classList.toggle('closed', close);
    $('fold').setAttribute('aria-expanded', String(!close));
    $('fold').textContent = close ? '▴' : '▾';
  }
  $('fold').addEventListener('click', () => fold(!$('panel').classList.contains('closed')));
  if (matchMedia('(max-width:640px)').matches) fold(true);

  map.on('zoomend', () => {
    if (map.getZoom() < 11) toast('Zoom in to see buildings', 0);
    else if ($('toast').textContent === 'Zoom in to see buildings') toast('');
  });

  // ---------- address search ----------
  const ABBR = { street: 'st', avenue: 'ave', road: 'rd', boulevard: 'blvd', drive: 'dr', crescent: 'cres', court: 'crt',
    place: 'pl', lane: 'ln', square: 'sq', terrace: 'terr', parkway: 'pkwy', circle: 'cir', gardens: 'gdns', heights: 'hts',
    trail: 'trl', east: 'e', west: 'w', north: 'n', south: 's' };
  const norm = (t) => String(t).toLowerCase().replace(/[.,'’]/g, '').replace(/\s+/g, ' ').trim()
    .split(' ').map((w) => ABBR[w] || w).join(' ');
  const addrCache = new Map();
  function addrShard(k) {
    if (!addrCache.has(k)) {
      addrCache.set(k, fetch(`${DATA}addr/${k}.json`).then((r) => (r.ok ? r.json() : []))
        .then((rows) => rows.map((r) => ({ n: norm(r[0]), label: r[0], id: r[1], c: [r[2], r[3]] }))).catch(() => []));
    }
    return addrCache.get(k);
  }
  function shardFor(nq) {
    const m = nq.match(/^\S*\d\S*\s+(.*)$/); // "100a queen st w" → search the "q" shard
    const c = (m ? m[1] : nq)[0] || '';
    return c >= 'a' && c <= 'z' ? c : '0';
  }
  let searchSeq = 0;
  let hits = [];
  async function runSearch() {
    const nq = norm($('q').value);
    const seq = ++searchSeq;
    const res = $('results');
    if (nq.length < 3) { res.replaceChildren(); hits = []; return; }
    const rows = await addrShard(shardFor(nq));
    if (seq !== searchSeq) return;
    const starts = [];
    const contains = [];
    for (const r of rows) {
      if (r.n.startsWith(nq)) starts.push(r);
      else if (starts.length < 8 && r.n.includes(nq)) contains.push(r);
      if (starts.length >= 8) break;
    }
    hits = [...starts, ...contains].slice(0, 8);
    if (!hits.length) {
      res.replaceChildren(el('small', rows.length ? 'No matching address' : 'Address search isn’t built yet'));
      return;
    }
    res.replaceChildren(...hits.map((h, i) => {
      const b = el('button', h.label);
      b.dataset.i = i;
      b.setAttribute('role', 'option');
      b.append(el('small', h.id ? 'Matched to a building' : 'No building at this point'));
      return b;
    }));
  }
  function goTo(h) {
    if (!h) return;
    $('results').replaceChildren();
    $('q').value = h.label;
    $('q').blur();
    map.flyTo({ center: h.c, zoom: 17.6, pitch: 60, essential: true });
    if (h.id) select({ id: h.id, properties: {} });
    else toast('No mapped building contains this address point', 3000);
  }
  let searchTimer;
  $('q').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 180); });
  $('q').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); goTo(hits[0]); }
    if (e.key === 'Escape') { $('results').replaceChildren(); }
  });
  $('results').addEventListener('click', (e) => goTo(hits[e.target.closest('button')?.dataset.i]));

  // ---------- dataset metadata ----------
  try {
    const r = await fetch(`${DATA}meta.json`, { cache: 'no-cache' });
    if (!r.ok) throw new Error(r.status);
    const m = await r.json();
    state.meta = m;
    const src = m.source || {};
    const when = src.last_modified ? new Date(src.last_modified).toLocaleDateString('en-CA', { year: 'numeric', month: 'short', day: 'numeric' }) : null;
    $('sub').textContent = `${src.year ? `${src.year} release` : 'Latest release'}${when ? `, published ${when}` : ''}. Click any building for its addresses and attributes.`;
    $('sCount').textContent = fmt(m.count);
    $('sTall').textContent = fmt(m.tallest?.h);
    if (m.addresses) {
      $('sAddr').textContent = `${fmt((100 * m.addresses.parts_with_address) / Math.max(1, m.count), 0)}%`;
      $('sPts').textContent = `${fmt((100 * (m.addresses.in + m.addresses.near)) / Math.max(1, m.addresses.points), 0)}%`;
      $('sAddrBox').hidden = false;
      $('sPtsBox').hidden = false;
    }
    $('stats').hidden = false;
    renderChart();
    if (state.colour === 'greenroof') {
      legend();
      map.setPaintProperty('bldg', 'fill-extrusion-color', colourExpr());
    }
    renderPlaces();
  } catch {
    $('sub').textContent = 'Building tiles aren’t built yet.';
    toast('No massing data found next to this page. Run the “Build 3D massing” workflow (or scripts/massing/build.sh) first.', 0);
  }
}
