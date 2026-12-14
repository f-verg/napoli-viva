export const carModels = {
  panda: { name: 'Fiat Panda', paint: '#d9ded5', width: 10, length: 16, nose: 7, tail: 8, cabin: 9, curve: 2 },
  fiat500: { name: 'Fiat 500', paint: '#e7b065', width: 10, length: 15, nose: 5, tail: 5, cabin: 7, curve: 6 },
  ypsilon: { name: 'Lancia Ypsilon', paint: '#59818a', width: 10, length: 17, nose: 6, tail: 7, cabin: 7, curve: 4 },
  clio: { name: 'Renault Clio', paint: '#b7584a', width: 11, length: 19, nose: 8, tail: 8, cabin: 8, curve: 4 },
};

const ink = '#292a2a';
const coats = ['#b65549', '#d2a153', '#547982', '#66785d'];
export const WALK_ZOOM = 17;

function spriteCanvas(size) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.translate(size / 2, size / 2);
  return ctx;
}

function polygon(ctx, points, color, outline) {
  ctx.beginPath();
  for (const [i, [x, y]] of points.entries()) {
    if (i) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  if (outline) {
    ctx.strokeStyle = outline;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
}

export function carSprite({ paint, width: w, length: l, nose, tail, cabin, curve }) {
  const ctx = spriteCanvas(64);
  ctx.fillStyle = '#292a2a44';
  ctx.beginPath();
  ctx.ellipse(3, 5, w + 2, l + 1, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = ink;
  for (const x of [-w - 2, w - 2]) {
    for (const y of [-l + 6, l - 10]) {
      ctx.beginPath();
      ctx.roundRect(x, y, 4, 7, 1);
      ctx.fill();
    }
  }
  const body = [
    [-nose, -l], [nose, -l], [w, -l + curve], [w, l - curve],
    [tail, l], [-tail, l], [-w, l - curve], [-w, -l + curve],
  ];
  polygon(ctx, body, paint, ink);
  polygon(ctx, [[w - 3, -l + curve + 1], [w, -l + curve], [w, l - curve], [tail, l], [tail - 2, l - 3]], '#292a2a48');
  polygon(ctx, [[-cabin, -l + 8], [cabin, -l + 8], [cabin - 1, 8], [-(cabin - 1), 8]], '#344a55', ink);
  polygon(ctx, [[-cabin + 1, -6], [cabin - 1, -6], [cabin - 2, 4], [-cabin + 2, 4]], paint);
  ctx.fillStyle = '#91b0b5';
  ctx.fillRect(-cabin + 2, -l + 9, cabin, 2);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(side * (nose - 1), -l + 3, 2.4, curve > 4 ? 2.4 : 1.3, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#fff1c8';
    ctx.fill();
    ctx.fillStyle = '#9b342e';
    ctx.fillRect(side * (tail - 2) - 1, l - 4, 2, 2.5);
  }
  ctx.fillStyle = '#eae2cc';
  ctx.fillRect(-3, l - 2, 6, 1.5);
  return ctx.getImageData(0, 0, 64, 64);
}

function walkerSprite(coat, step) {
  const ctx = spriteCanvas(40);
  const stride = [-4, 0, 4, 0][step];
  ctx.translate(0, 10);
  ctx.beginPath();
  ctx.ellipse(2, 2, 7, 2.5, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#292a2a44';
  ctx.fill();
  ctx.lineCap = 'round';
  for (const side of [-1, 1]) {
    ctx.strokeStyle = ink;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(side * 2, -8);
    ctx.lineTo(side * (2 + stride), -1 + Math.max(0, -side * stride / 2));
    ctx.stroke();
    ctx.strokeStyle = coat;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(side * 3, -14);
    ctx.lineTo(side * (4 - stride / 2), -8);
    ctx.stroke();
  }
  polygon(ctx, [[-3, -16], [3, -16], [4, -8], [-4, -8]], coat, ink);
  ctx.beginPath();
  ctx.arc(0, -19, 3.2, 0, Math.PI * 2);
  ctx.fillStyle = '#bc8c69';
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  return ctx.getImageData(0, 0, 40, 40);
}

export function installWalkers(map) {
  coats.forEach((coat, i) => {
    for (let step = 0; step < 4; step++) {
      map.addImage(`walk-${i}-${step}`, walkerSprite(coat, step), {pixelRatio: 2});
    }
  });
  map.addLayer({
    id: 'walkers-icons', type: 'symbol', source: 'walkers', minzoom: WALK_ZOOM,
    layout: {
      'icon-image': ['get', 'model'],
      'icon-size': ['interpolate', ['linear'], ['zoom'], WALK_ZOOM, .65, 20, 1.3],
      'icon-anchor': 'bottom',
      'icon-offset': [0, 4],
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
  });
}

export function newWalker(path, index) {
  return {
    path, m: path.total * (.15 + Math.random() * .7), speed: 1 + Math.random() * .55,
    coat: index % coats.length, phase: index % 4, reverse: index % 2 !== 0,
  };
}

export function walkerModel(walker) {
  return `walk-${walker.coat}-${(Math.floor(walker.m / .32) + walker.phase) % 4}`;
}
