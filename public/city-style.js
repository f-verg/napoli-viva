// Piazza del Plebiscito and the surrounding streets, not a citywide texture survey.
export const district = [14.2471, 40.8358];
const detailZoom = 16;
const materials = [
  {id: 'tuff', wall: '#ccab82', band: '#a68665', trim: '#e5ccac', recess: '#665f54'},
  {id: 'plaster', wall: '#c69a82', band: '#a07764', trim: '#e2ba9f', recess: '#66524e'},
  {id: 'stone', wall: '#aba49a', band: '#8a8177', trim: '#cec4b5', recess: '#555557'},
];
const height = ['coalesce', ['get', 'render_height'], ['get', 'height'], 11];
const base = ['coalesce', ['get', 'render_min_height'], 0];
const heightBand = (low, middle, high) =>
  ['step', height, low, 12, middle, 23, high];

export function paintCity(style) {
  style.light = {anchor: 'map', position: [1.5, 230, 55], color: '#fff3df', intensity: .4};
  const building = style.layers.find(l => l['source-layer'] === 'building' && l.type === 'fill');
  for (const layer of style.layers) {
    const source = layer['source-layer'];
    const id = layer.id;
    let paint;
    if (layer.type === 'background') paint = {'background-color': '#ded2bc'};
    if (layer.type === 'fill') {
      if (source === 'water') paint = {'fill-color': '#559fa9'};
      if (source === 'building') paint = {'fill-color': '#af8e77', 'fill-outline-color': '#76675c'};
      if (source === 'park' || /grass|wood|garden|forest/.test(id)) paint = {'fill-color': '#9aa77a'};
      if (/residential|commercial|industrial/.test(id)) paint = {'fill-color': '#ddd0bb'};
      if (id === 'road_area_pattern') {
        delete layer.paint['fill-pattern'];
        paint = {'fill-color': '#b3aaa0', 'fill-outline-color': '#8c8176'};
      }
    }
    if (layer.type === 'line' && source === 'transportation' && !/rail|ferry|bridge|tunnel/.test(id)) {
      paint = {'line-color': /casing|outline/.test(id) ? '#aea295' : '#f1e7d6'};
    }
    if (paint) layer.paint = {...layer.paint, ...paint};
  }
  if (building && !style.layers.some(l => l.type === 'fill-extrusion' && l['source-layer'] === 'building')) {
    style.layers.splice(style.layers.indexOf(building) + 1, 0, {
      id: 'viva-buildings', type: 'fill-extrusion', source: building.source,
      'source-layer': 'building', minzoom: 13,
    });
  }
  for (const layer of style.layers.filter(l => l.type === 'fill-extrusion' && l['source-layer'] === 'building')) {
    layer.paint = {
      ...layer.paint, 'fill-extrusion-base': base, 'fill-extrusion-height': height,
      'fill-extrusion-color': heightBand('#b88d76', '#c4aa85', '#ada197'),
      'fill-extrusion-opacity': 1, 'fill-extrusion-vertical-gradient': false,
    };
  }
  return style;
}

function materialSprite({wall, band, trim, recess}) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, 32, 32);
  ctx.fillStyle = band;
  ctx.fillRect(0, 0, 32, 2);
  ctx.fillRect(0, 16, 32, 2);
  for (const y of [5, 21]) {
    for (const x of [3, 19]) {
      ctx.fillStyle = trim;
      ctx.fillRect(x, y, 10, 9);
      ctx.fillStyle = recess;
      ctx.fillRect(x + 2, y + 2, 6, 6);
      ctx.fillStyle = trim;
      ctx.fillRect(x + 4, y + 2, 1, 6);
    }
  }
  return ctx.getImageData(0, 0, 32, 32);
}

function roofSprite() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#937461';
  ctx.fillRect(0, 0, 32, 32);
  for (let x = 0; x < 32; x += 4) {
    ctx.fillStyle = '#ae8b74';
    ctx.fillRect(x, 0, 1, 32);
    ctx.fillStyle = '#826756';
    ctx.fillRect(x + 3, 0, 1, 32);
  }
  return ctx.getImageData(0, 0, 32, 32);
}

export function installDistrictDetail(map) {
  for (const material of materials) map.addImage(`napoli-${material.id}`, materialSprite(material));
  map.addImage('napoli-roof', roofSprite());
  const near = ['<=', ['distance', {type: 'Point', coordinates: district}], 430];
  for (const layer of map.getStyle().layers.filter(l => l.type === 'fill-extrusion' && l['source-layer'] === 'building')) {
    const filter = layer.filter || ['all'];
    const minzoom = Math.max(layer.minzoom ?? 0, detailZoom);
    const maxzoom = layer.maxzoom ?? 24;
    if (minzoom >= maxzoom) continue;
    map.addLayer({
      ...layer, id: `${layer.id}-district`, minzoom, maxzoom,
      filter: ['all', filter, near],
      paint: {...layer.paint, 'fill-extrusion-pattern': heightBand('napoli-plaster', 'napoli-tuff', 'napoli-stone')},
    }, layer.id);
    // MapLibre uses one extrusion pattern for walls and roofs. Cap the walls with a thin roof course.
    map.addLayer({
      ...layer, id: `${layer.id}-district-roof`, minzoom, maxzoom,
      filter: ['all', filter, near, ['>', height, base]],
      paint: {...layer.paint, 'fill-extrusion-base': height, 'fill-extrusion-height': ['+', height, .16],
        'fill-extrusion-pattern': 'napoli-roof'},
    }, layer.id);
    map.addLayer({
      ...layer, id: `${layer.id}-outside-district`, minzoom, maxzoom,
      filter: ['all', filter, ['!', near]],
    }, layer.id);
    map.setLayerZoomRange(layer.id, layer.minzoom ?? 0, minzoom);
  }
}
