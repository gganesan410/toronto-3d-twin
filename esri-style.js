// Turn Esri vector-tile basemaps (ArcGIS "root.json" styles + tiled MapServer rasters)
// into a single MapLibre style. Esri styles are Mapbox-GL-style already, but they use
// relative URLs, ArcGIS service JSON instead of TileJSON, and multi-font stacks the
// ArcGIS font endpoint can't serve. This file fixes those three things.

const serviceCache = new Map();
const POWERED = 'Powered by <a href="https://www.esri.com">Esri</a>';

async function getJSON(url, fetchImpl) {
  const r = await fetchImpl(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

async function serviceInfo(url, fetchImpl) {
  const key = url.replace(/\/+$/, '');
  if (!serviceCache.has(key)) {
    serviceCache.set(key, getJSON(`${key}?f=json`, fetchImpl).catch(() => ({})));
  }
  return serviceCache.get(key);
}

// new URL() percent-encodes {z}/{fontstack} placeholders; MapLibre needs them literal.
const abs = (u, base) => new URL(u, base).href.replace(/%7B/gi, '{').replace(/%7D/gi, '}');

function prefixImage(v, pre) {
  if (typeof v === 'string') return pre + v;
  if (Array.isArray(v)) return ['concat', pre, v];
  return v;
}

// layers: ordered bottom → top. Each is {raster: MapServerURL, opacity?, maxzoom?} or {style: rootJsonURL}.
// Labels/icons are kept only from the top-most vector style so fonts never clash.
export async function buildEsriStyle(layers, { fetchImpl = fetch } = {}) {
  const style = { version: 8, sources: {}, layers: [], sprite: [], glyphs: undefined };
  const lastStyleIdx = layers.map((l) => !!l.style).lastIndexOf(true);
  const attributions = new Set();

  const parts = await Promise.all(layers.map(async (l) => {
    if (l.xyz) return { l };
    if (l.raster) return { l, info: await serviceInfo(l.raster, fetchImpl) };
    const sj = await getJSON(l.style, fetchImpl);
    const srcInfo = {};
    for (const [k, s] of Object.entries(sj.sources || {})) {
      if (s.url) {
        // Styles stored on a "Vector Tile Service" item use paths relative to the service, not the item.
        const base = l.service && !/^https?:/i.test(s.url) ? `${l.service}/resources/styles/root.json` : l.style;
        const u = abs(s.url, base).replace(/\/+$/, '');
        srcInfo[k] = { url: u, info: await serviceInfo(u, fetchImpl) };
      }
    }
    return { l, sj, srcInfo };
  }));

  parts.forEach(({ l, info, sj, srcInfo }, i) => {
    const p = `b${i}`;
    if (l.xyz) {
      // Plain XYZ raster tiles (e.g. OpenStreetMap): no ArcGIS service JSON to read.
      style.sources[p] = { type: 'raster', tiles: [l.xyz], tileSize: 256, maxzoom: l.maxzoom ?? 19, attribution: l.attribution };
      style.layers.push({ id: `${p}-raster`, type: 'raster', source: p, paint: { 'raster-opacity': l.opacity ?? 1 } });
      return;
    }
    if (l.raster) {
      const base = l.raster.replace(/\/+$/, '');
      const lods = info?.tileInfo?.lods;
      style.sources[p] = {
        type: 'raster',
        tiles: [`${base}/tile/{z}/{y}/{x}`],
        tileSize: 256,
        maxzoom: l.maxzoom ?? info?.maxLOD ?? (lods ? lods[lods.length - 1].level : 19),
        attribution: `${info?.copyrightText || 'Esri'} | ${POWERED}`,
      };
      if (info?.copyrightText) attributions.add(info.copyrightText);
      style.layers.push({ id: `${p}-raster`, type: 'raster', source: p, paint: { 'raster-opacity': l.opacity ?? 1 } });
      return;
    }

    const isTop = i === lastStyleIdx;
    const spriteId = isTop ? 'default' : p;
    if (sj.sprite) style.sprite.push({ id: spriteId, url: abs(sj.sprite, l.style) });
    const gBase = l.service && !/^https?:/i.test(sj.glyphs || '') ? `${l.service}/resources/styles/root.json` : l.style;
    if (isTop && sj.glyphs) style.glyphs = abs(sj.glyphs, gBase);

    for (const [k, s] of Object.entries(sj.sources || {})) {
      const si = srcInfo[k];
      const src = { ...s };
      if (si) {
        delete src.url;
        const tpl = (si.info.tiles && si.info.tiles[0]) || 'tile/{z}/{y}/{x}.pbf';
        src.tiles = [abs(tpl, `${si.url}/`)];
        src.maxzoom = si.info.maxLOD ?? si.info.maxzoom ?? 15;
        if (src.maxzoom > 16) src.maxzoom = 16;
        src.minzoom = si.info.minLOD ?? 0;
        src.attribution = `${si.info.copyrightText || 'Esri'} | ${POWERED}`;
        if (si.info.copyrightText) attributions.add(si.info.copyrightText);
      }
      style.sources[`${p}-${k}`] = src;
    }

    for (const ly of sj.layers || []) {
      if (ly.type === 'symbol' && !isTop) continue;
      const out = JSON.parse(JSON.stringify(ly));
      out.id = `${p}-${ly.id}`;
      if (out.source) out.source = `${p}-${out.source}`;
      const lay = out.layout || {};
      const paint = out.paint || {};
      if (Array.isArray(lay['text-font'])) lay['text-font'] = lay['text-font'].slice(0, 1);
      if (!isTop) {
        if (lay['icon-image']) lay['icon-image'] = prefixImage(lay['icon-image'], `${p}:`);
        for (const k of ['fill-pattern', 'line-pattern', 'background-pattern']) {
          if (paint[k]) paint[k] = prefixImage(paint[k], `${p}:`);
        }
      }
      style.layers.push(out);
    }
  });

  if (!style.sprite.length) delete style.sprite;
  if (!style.glyphs) delete style.glyphs;
  style.attribution = [...attributions];
  return style;
}

// Community Map of Canada basemaps published by Esri Canada (owner "esrica" / "EsriCanadaContent").
const ITEM = (id) => `https://www.arcgis.com/sharing/rest/content/items/${id}/resources/styles/root.json`;
const CANADA_VTS = 'https://tiles.arcgis.com/tiles/B6yKvIZqzuOr0jBR/arcgis/rest/services/Canada_Topographic/VectorTileServer';

export const ESRI_CANADA_BASEMAPS = {
  lightgrey: {
    label: 'Light grey',
    dark: false,
    layers: [{ style: ITEM('40339061e724421283e79feeff6dd12b'), service: CANADA_VTS }],
  },
  topo: {
    label: 'Topographic',
    dark: false,
    layers: [
      { raster: 'https://services.arcgisonline.com/arcgis/rest/services/Elevation/World_Hillshade/MapServer', opacity: 0.74, maxzoom: 16 },
      { style: ITEM('6d0ed88458c6429d99331260fb7bf2b0') },
      { raster: 'https://tiles.arcgis.com/tiles/B6yKvIZqzuOr0jBR/arcgis/rest/services/Canada_Hillshade/MapServer', maxzoom: 16 },
      { style: `${CANADA_VTS}/resources/styles/root.json` },
    ],
  },
  darkgrey: {
    label: 'Dark grey',
    dark: true,
    layers: [{ style: ITEM('6d3015495c50476aaede24cc4064b99c'), service: CANADA_VTS }],
  },
  night: {
    label: 'Streets (night)',
    dark: true,
    layers: [{ style: ITEM('77cdce3e37204a06be9da9572e892fde') }, { style: ITEM('39993eb699cf449fb205a8b942e3431c') }],
  },
  imagery: {
    label: 'Imagery hybrid',
    dark: true,
    layers: [
      { raster: 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer', maxzoom: 19 },
      { style: ITEM('85e2f70a08494305b60af53bd6fd5cbe') },
    ],
  },
};

// OpenStreetMap standard tiles. Usage policy: https://operations.osmfoundation.org/policies/tiles/
// (fine for a personal or low-traffic project with visible attribution; use a tile provider for heavy traffic).
export const OSM_BASEMAP = {
  label: 'OpenStreetMap',
  dark: false,
  credit: 'Basemap: © OpenStreetMap contributors (ODbL).',
  layers: [{
    xyz: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    maxzoom: 19,
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }],
};

for (const d of Object.values(ESRI_CANADA_BASEMAPS)) d.credit = 'Basemaps: Esri Canada Community Map of Canada.';
export const BASEMAPS = { ...ESRI_CANADA_BASEMAPS, osm: OSM_BASEMAP };
