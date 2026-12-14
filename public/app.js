import {district, installDistrictDetail, paintCity} from './city-style.js';
import {carModels, carSprite, installWalkers, newWalker, walkerModel, WALK_ZOOM} from './street-art.js';

const $=id=>document.getElementById(id), home={center:[14.2485,40.838],zoom:14.6,pitch:57,bearing:-28};
const empty=()=>({type:'FeatureCollection',features:[]}); const feature=(p,properties)=>({type:'Feature',geometry:{type:'Point',coordinates:p},properties});
const places=[['Centro storico',14.2537,40.8492],['Lungomare',14.2351,40.8299],['Vomero',14.231,40.8442],['Posillipo',14.2056,40.8121],['Molo Beverello',14.2566,40.8373],['Piazza del Plebiscito',14.2471,40.8358],['Stadio Maradona',14.1931,40.828],['Castel dell’Ovo',14.2475,40.8282],['Maschio Angioino',14.2527,40.8384],['Vesuvio',14.426,40.822]];
const enabled={bus:true,tram:true,metro:true,car:true,boat:true,walker:true}; let paused=false, map, ready=false, cars=[], walkers=[], boats=[], gps=[], ais=[], rail=[], routeData=empty(), stops=empty(), lastFrame=0, lastDraw=0, gpsAt=0;
function clock(){ $('clock').textContent=new Intl.DateTimeFormat('it-IT',{timeZone:'Europe/Rome',hour:'2-digit',minute:'2-digit'}).format(new Date()); } clock();setInterval(clock,1000);
for(const [name,lng,lat] of places){const b=document.createElement('button');b.textContent=name;b.onclick=()=>map?.flyTo({center:name==='Piazza del Plebiscito'?district:[lng,lat],zoom:name==='Piazza del Plebiscito'?17.8:name==='Vesuvio'?12.5:15.5,pitch:57,duration:1500});$('places').append(b)}
function toast(s){$('toast').textContent=s;$('toast').hidden=false;clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('toast').hidden=true,4500)}
$('home').onclick=()=>map?.flyTo({...home,duration:1200});$('view').onclick=()=>{if(!map)return;const flat=map.getPitch()>15;map.easeTo({pitch:flat?0:57,bearing:flat?0:-28,duration:700});$('view').textContent=flat?'2D':'3D'};$('panelButton').onclick=()=>$('panel').classList.toggle('closed');$('pause').onclick=()=>{paused=!paused;$('pause').textContent=paused?'▶':'Ⅱ';$('pause').setAttribute('aria-pressed',String(paused))};
for(const i of document.querySelectorAll('[data-layer]'))i.onchange=()=>{enabled[i.dataset.layer]=i.checked;draw();};$('resetLayers').onclick=()=>{for(const i of document.querySelectorAll('[data-layer]')){i.checked=true;enabled[i.dataset.layer]=true}draw()};
const vehicleStyles={bus:['#e78337',17,39],tram:['#d95051',17,43],metro:['#3976a3',18,43],unknown:['#777d70',17,32],boat:['#f4f3e1',17,32],ferry:['#e9eee4',21,43]};
function sprite(name){const [color,w,h]=vehicleStyles[name];const c=document.createElement('canvas');c.width=c.height=64;const ctx=c.getContext('2d');ctx.translate(32,32);const x=-w/2,y=-h/2;function rect(a,b,ww,hh,r,fill){ctx.fillStyle=fill;ctx.beginPath();ctx.roundRect(a,b,ww,hh,r);ctx.fill()};ctx.fillStyle='#283c3b35';ctx.beginPath();ctx.ellipse(3,5,w*.72,h*.55,0,0,Math.PI*2);ctx.fill();if(name==='boat'||name==='ferry'){ctx.fillStyle='#e2f8f3aa';ctx.beginPath();ctx.moveTo(-w*.8,h*.35);ctx.lineTo(-w*1.1,h*.85);ctx.lineTo(0,h*.61);ctx.lineTo(w*1.1,h*.85);ctx.lineTo(w*.8,h*.35);ctx.fill();ctx.beginPath();ctx.moveTo(0,y-3);ctx.quadraticCurveTo(w*.65,y+8,w*.5,0);ctx.lineTo(w*.4,h*.43);ctx.lineTo(-w*.4,h*.43);ctx.lineTo(-w*.5,0);ctx.quadraticCurveTo(-w*.65,y+8,0,y-3);ctx.fillStyle=color;ctx.fill();rect(-w*.29,-h*.13,w*.58,h*.38,3,'#378998');rect(-w*.23,-h*.08,w*.46,h*.13,2,'#b1d6cf');}else{for(const yy of [y+4,y+h-9]){rect(x-2,yy,4,7,2,'#344140');rect(x+w-2,yy,4,7,2,'#344140')}rect(x+2,y+3,w,h,4,'#40524c');rect(x,y,w,h,4,color);rect(x+2,y+2,w-4,5,2,'#fff5cd');rect(x+2,y+8,w-4,5,2,'#526e77');if(h>30){for(let yy=y+15;yy<y+h-7;yy+=7)rect(x+2,yy,w-4,4,1,'#93b7b7');}else rect(x+2,y+h-7,w-4,4,1,'#78969c');rect(x+2,y+h-3,3,2,1,'#a7393a');rect(x+w-5,y+h-3,3,2,1,'#a7393a');if(name==='taxi')rect(-3,-3,6,5,1,'#f2c553');}return ctx.getImageData(0,0,64,64)}
const dist=(a,b)=>Math.hypot((a[0]-b[0])*84400,(a[1]-b[1])*111100);const heading=(a,b)=>Math.atan2((b[0]-a[0])*84400,(b[1]-a[1])*111100)*180/Math.PI;
function pathInfo(coords){let d=[0];for(let i=1;i<coords.length;i++)d.push(d[i-1]+dist(coords[i-1],coords[i]));return {coords,d,total:d.at(-1)}}
function along(path,m){const {coords,d,total}=path;m=Math.max(0,Math.min(m,total));let lo=1,hi=d.length-1;while(lo<hi){const mid=(lo+hi)>>1;if(d[mid]<m)lo=mid+1;else hi=mid}const a=coords[lo-1],b=coords[lo],t=(m-d[lo-1])/Math.max(.001,d[lo]-d[lo-1]);return {p:[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t],bearing:heading(a,b)}}
let roadPaths=[];
const carNames = Object.keys(carModels);
const roadClasses = new Set(['primary','secondary','tertiary','minor','street','street_limited','residential','service','trunk','motorway','unclassified']);
const footClasses = new Set(['footway','pedestrian','steps','path']);
function spawn(index) {
  const path = roadPaths[Math.floor(Math.random() * roadPaths.length)];
  return {path, m: Math.random() * path.total, speed: 3 + Math.random() * 5,
    model: carNames[index % carNames.length], reverse: Math.random() < .48};
}

function visiblePaths(layers, accepts, minLength) {
  if (!layers.length) return [];
  const seen = new Set(), paths = [];
  for (const f of map.queryRenderedFeatures(undefined, {layers})) {
    if (f.properties.brunnel === 'tunnel' || !accepts(f.properties)) continue;
    const {type, coordinates} = f.geometry;
    const lines = type === 'LineString' ? [coordinates] : type === 'MultiLineString' ? coordinates : [];
    for (const line of lines) {
      if (line.length < 2) continue;
      const key = JSON.stringify([line[0], line.at(-1)].sort());
      if (seen.has(key)) continue;
      seen.add(key);
      const path = pathInfo(line);
      if (path.total >= minLength) paths.push(path);
    }
  }
  return paths;
}

function refreshStreets() {
  const zoom = map.getZoom();
  const lines = map.getStyle().layers.filter(l => l['source-layer'] === 'transportation' && l.type === 'line');
  roadPaths = zoom >= 13 ? visiblePaths(
    lines.filter(l => !/rail|ferry|tunnel|casing|path|pedestrian/.test(l.id)).map(l => l.id),
    p => roadClasses.has(p.class), 45,
  ) : [];
  cars = Array.from({length: Math.min(105, roadPaths.length)}, (_, i) => spawn(i));
  const footPaths = zoom >= WALK_ZOOM ? visiblePaths(
    lines.filter(l => /path|pedestrian/.test(l.id) && !/tunnel|casing/.test(l.id)).map(l => l.id),
    p => p.class === 'pedestrian' || (p.class === 'path' && footClasses.has(p.subclass ?? p.class)), 10,
  ) : [];
  walkers = footPaths.slice(0, 40).map(newWalker);
  draw();
}
const boatPaths=[[[14.2575,40.8327],[14.2635,40.828],[14.269,40.820],[14.276,40.810]],[[14.238,40.822],[14.245,40.818],[14.256,40.816],[14.27,40.813]],[[14.214,40.806],[14.225,40.807],[14.236,40.81],[14.248,40.81]]];boats=boatPaths.flatMap((p,i)=>{const path=pathInfo(p);return [0.2,0.65].map((q,j)=>({path,m:path.total*q,speed:2.8+j,model:j?'ferry':'boat',reverse:!!((i+j)%2)}))});
function simulated(v,kind){let z=along(v.path,v.m);if(v.reverse)z.bearing+=180;return feature(z.p,{kind,model:v.model,bearing:z.bearing,quality:'decorative',name:kind==='car'?carModels[v.model].name:'Illustrative boat'})}
function setData(id,data){map.getSource(id)?.setData(data)}
function draw(){if(!ready)return;setData('traffic',{type:'FeatureCollection',features:enabled.car&&map.getZoom()>=13?cars.map(c=>simulated(c,'car')):[]});setData('boats',{type:'FeatureCollection',features:enabled.boat?(ais.filter(f=>Date.now()/1000-f.properties.observed<=300).length?[]:boats.map(c=>simulated(c,'boat'))):[]});setData('gps',{type:'FeatureCollection',features:gps.filter(f=>f.properties.kind==='unknown' || enabled[f.properties.kind]).filter(f=>Date.now()/1000-f.properties.observed<=300)});setData('ais',{type:'FeatureCollection',features:enabled.boat?ais.filter(f=>Date.now()/1000-f.properties.observed<=300):[]});setData('rail',{type:'FeatureCollection',features:enabled.metro?rail:[]});const visibility=enabled.metro?'visible':'none';if(map.getLayoutProperty('rail-lines','visibility')!==visibility){map.setLayoutProperty('rail-lines','visibility',visibility);map.setLayoutProperty('rail-stations','visibility',visibility);}
  setData('walkers', {type: 'FeatureCollection', features: enabled.walker && map.getZoom() >= WALK_ZOOM
    ? walkers.map(w => feature(along(w.path, w.m).p, {model: walkerModel(w), quality: 'decorative'})) : []});
}
function frame(t) {
  const dt = Math.min(.1, (t - lastFrame) / 1000 || 0);
  lastFrame = t;
  if (ready && !paused) {
    for (const [i, v] of cars.entries()) {
      v.m += (v.reverse ? -1 : 1) * v.speed * dt;
      if (v.m < 0 || v.m > v.path.total) Object.assign(v, spawn(i));
    }
    for (const actors of [boats, walkers]) {
      for (const v of actors) {
        v.m += (v.reverse ? -1 : 1) * v.speed * dt;
        if (v.m < 0 || v.m > v.path.total) {
          v.reverse = !v.reverse;
          v.m = Math.max(0, Math.min(v.path.total, v.m));
        }
      }
    }
  }
  if (ready && t - lastDraw > (paused ? 1000 : 160)) {
    lastDraw = t;
    draw();
  }
  requestAnimationFrame(frame);
}
function iconLayer(id,source,scale){return {id,type:'symbol',source,layout:{'icon-image':['get','model'],'icon-size':['interpolate',['linear'],['zoom'],11,scale*.65,15,scale,18,scale*1.5],'icon-rotate':['coalesce',['get','bearing'],0],'icon-rotation-alignment':'map','icon-pitch-alignment':'map','icon-allow-overlap':true,'icon-ignore-placement':true}}}
function popup(e){const f=e.features?.[0];if(!f)return;const p=f.properties,el=document.createElement('div'),b=document.createElement('b');b.textContent=p.name||p.label||'Vehicle';el.append(b);for(const s of [p.route?'Line '+p.route:null,p.quality==='gps'?'GPS observed · '+new Date(p.observed*1000).toLocaleTimeString('it-IT',{timeZone:'Europe/Rome'}):p.quality==='ais'?'AIS observed · '+new Date(p.observed*1000).toLocaleTimeString('it-IT',{timeZone:'Europe/Rome'}):p.quality==='scheduled'?'Scheduled estimate · not live':p.quality==='decorative'?'Illustrative · not tracked':p.label?'Scheduled station':null,p.destination?'Towards '+p.destination:null]){if(!s)continue;const q=document.createElement('p');q.textContent=s;el.append(q)}new maplibregl.Popup({closeButton:true}).setLngLat(e.lngLat).setDOMContent(el).addTo(map)}
async function loadMap() {
  if (!window.maplibregl) throw Error('MapLibre CDN unavailable');
  const res = await fetch('https://tiles.openfreemap.org/styles/liberty');
  if (!res.ok) throw Error('Map tiles unavailable');
  map = new maplibregl.Map({container:'map',style:paintCity(await res.json()),...home,maxPitch:70,antialias:true,attributionControl:{compact:true}});
  map.addControl(new maplibregl.NavigationControl({visualizePitch:true}),'top-right');
  map.on('error', e => console.warn(e.error));
  await new Promise(resolve => map.once('load', resolve));
  installDistrictDetail(map);
  for (const name of Object.keys(vehicleStyles)) map.addImage(name, sprite(name), {pixelRatio: 2});
  for (const [name, profile] of Object.entries(carModels)) map.addImage(name, carSprite(profile), {pixelRatio: 2});
  for (const id of ['traffic','boats','gps','ais','rail','rail-routes','stations','landmarks','walkers']) {
    map.addSource(id, {type: 'geojson', data: empty()});
  }
  map.addLayer({id:'rail-lines',type:'line',source:'rail-routes',paint:{'line-color':['coalesce',['get','color'],'#477a99'],'line-width':3,'line-opacity':.8,'line-dasharray':[2,2]}});
  map.addLayer({id:'rail-stations',type:'circle',source:'stations',minzoom:13,paint:{'circle-radius':4,'circle-color':'#fef5df','circle-stroke-width':2,'circle-stroke-color':'#3976a3'}});
  map.addLayer({id:'rail-halo',type:'circle',source:'rail',paint:{'circle-radius':11,'circle-color':'#fff6d8','circle-opacity':.6,'circle-stroke-width':1.5,'circle-stroke-color':'#3976a3'}});
  map.addLayer({id:'gps-halo',type:'circle',source:'gps',paint:{'circle-radius':10,'circle-color':'#3aa481','circle-opacity':.45,'circle-stroke-width':1.5,'circle-stroke-color':'#218766'}});
  for (const [id, scale] of [['traffic',.65],['boats',1.2],['ais',1.35],['rail',1.1],['gps',1.25]]) {
    map.addLayer(iconLayer(id+'-icons',id,scale));
    map.on('click',id+'-icons',popup);
    map.on('mouseenter',id+'-icons',()=>map.getCanvas().style.cursor='pointer');
    map.on('mouseleave',id+'-icons',()=>map.getCanvas().style.cursor='');
  }
  installWalkers(map);
  map.on('click','rail-stations',popup);
  installAtmosphere();
  ready = true;
  $('loading').hidden = true;
  let streetsDirty = true;
  map.on('moveend', () => { streetsDirty = true; });
  map.on('idle', () => {
    if (!streetsDirty) return;
    streetsDirty = false;
    refreshStreets();
  });
  setData('rail-routes',routeData);
  setData('stations',stops);
  draw();
  requestAnimationFrame(frame);
}
async function fetchJSON(url){const r=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error('HTTP '+r.status);return r.json()}
function updateStatus(live,railInfo){const count=gps.filter(f=>Date.now()/1000-f.properties.observed<=300).length;$('liveCount').textContent=live.state==='ok'?count:'—';$('railCount').textContent=railInfo.state==='ok'?rail.length:'—';$('status').textContent=count&&live.state==='ok'?'GPS FEED CONNECTED':live.state==='disabled'?'GPS NOT CONFIGURED':live.state==='ok'?'NO FRESH GPS POSITIONS':'GPS FEED UNAVAILABLE';$('statusDot').className='dot '+(count&&live.state==='ok'?'live':'off');$('detail').textContent=(live.message||'')+' '+(railInfo.message||'');}
async function sync(){let live={state:'error',message:'GPS server unavailable.'}, scheduled={state:'error',message:'Rail schedule unavailable.'};const [a,b]=await Promise.allSettled([fetchJSON('/api/live'),fetchJSON('/api/rail')]);if(a.status==='fulfilled'){live=a.value;gps=live.features||[]}else gps=[];if(b.status==='fulfilled'){scheduled=b.value;rail=scheduled.features||[];routeData=scheduled.routes||empty();stops=scheduled.stops||empty()}else{rail=[];routeData=empty();stops=empty()}if(ready){setData('rail-routes',routeData);setData('stations',stops)}updateStatus(live,scheduled);draw()}
loadMap().catch(e=>{$('loading').querySelector('b').textContent='The map could not load.';$('loading').querySelector('small').textContent=e.message+' — check internet access and reload.'});async function poll(){await Promise.allSettled([sync(),syncAIS()]);setTimeout(poll,20000)}poll();

// v0.2: terrain, original landmark illustrations, a guided camera and local atmosphere.
let cinematic=false,tourTimer,lightMode='auto',weather=null,terrainOn=false;
const landmarks=[['Castel dell’Ovo',14.2475,40.8282,'castle'],['Maschio Angioino',14.2527,40.8384,'castle'],['Piazza del Plebiscito',14.2471,40.8358,'piazza'],['Stadio Maradona',14.1931,40.828,'stadium']];
function landmarkSprite(type){const c=document.createElement('canvas');c.width=128;c.height=100;const x=c.getContext('2d');const poly=(points,color)=>{x.beginPath();points.forEach(([a,b],i)=>i?x.lineTo(a,b):x.moveTo(a,b));x.closePath();x.fillStyle=color;x.fill()};x.fillStyle='#153e3933';x.beginPath();x.ellipse(66,79,51,13,0,0,Math.PI*2);x.fill();if(type==='castle'){poly([[15,43],[70,23],[111,44],[55,66]],'#ead2a4');poly([[15,43],[55,66],[55,84],[15,63]],'#be956b');poly([[55,66],[111,44],[111,65],[55,84]],'#d3ae7e');for(const [a,b] of [[22,40],[70,30],[96,48],[49,59]]){x.fillStyle='#c9a477';x.fillRect(a-7,b-24,15,28);x.fillStyle='#e6c594';x.beginPath();x.ellipse(a,b-24,8,4,0,0,Math.PI*2);x.fill();for(let j=-1;j<=1;j++){x.fillRect(a+j*5-2,b-30,4,6)}}}else if(type==='piazza'){poly([[12,64],[66,37],[117,59],[63,86]],'#dfc9aa');poly([[25,53],[62,29],[104,51],[65,72]],'#f7e5c4');x.fillStyle='#c5a57a';for(let j=0;j<7;j++)x.fillRect(32+j*10,49+Math.abs(j-3)*2,4,18);x.fillStyle='#a5a58b';x.beginPath();x.arc(64,39,22,Math.PI,0);x.fill();x.fillStyle='#e6d6b3';x.fillRect(44,40,40,10)}else{for(const [y,color] of [[69,'#b3b0a2'],[56,'#e6d9bb'],[50,'#73a4bd']]){x.fillStyle=color;x.beginPath();x.ellipse(64,y,52,25,0,0,Math.PI*2);x.fill()}x.fillStyle='#7bad79';x.beginPath();x.ellipse(64,50,32,14,0,0,Math.PI*2);x.fill();x.strokeStyle='#e9efcb';x.strokeRect(48,43,32,14)}return x.getImageData(0,0,128,100)}
function installAtmosphere(){map.addSource('elevation',{type:'raster-dem',tiles:['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],tileSize:256,maxzoom:15,encoding:'terrarium',attribution:'Mapzen / AWS Terrain Tiles'});for(const type of ['castle','piazza','stadium'])map.addImage('landmark-'+type,landmarkSprite(type),{pixelRatio:2});setData('landmarks',{type:'FeatureCollection',features:landmarks.map(([name,lng,lat,type])=>feature([lng,lat],{name,icon:'landmark-'+type,quality:'illustrated landmark'}))});map.addLayer({id:'landmark-art',type:'symbol',source:'landmarks',minzoom:12,layout:{'icon-image':['get','icon'],'icon-size':['interpolate',['linear'],['zoom'],12,.7,16,1.3,18,1.7],'icon-allow-overlap':true,'icon-anchor':'bottom'}});map.on('click','landmark-art',e=>{popup(e)});map.on('mousedown',stopTour);map.on('touchstart',stopTour);map.on('wheel',stopTour);map.on('click','landmark-art',e=>toast(e.features[0].properties.name+' · stylized landmark illustration'))}
$('terrain').onclick=()=>{if(!ready)return;terrainOn=!terrainOn;try{map.setTerrain(terrainOn?{source:'elevation',exaggeration:1.15}:null);$('terrain').setAttribute('aria-pressed',String(terrainOn))}catch(e){terrainOn=false;toast('Terrain unavailable')}};
function stopTour(){cinematic=false;clearTimeout(tourTimer);$('cinema').setAttribute('aria-pressed','false')}
let tourIndex=0;function tourStep(){if(!cinematic)return;const [name,lng,lat]=places[tourIndex++%places.length];map.flyTo({center:[lng,lat],zoom:name==='Vesuvio'?12.4:15.3,pitch:62,bearing:-30+(tourIndex%4)*20,duration:4500});toast(name);tourTimer=setTimeout(tourStep,10000)}
$('cinema').onclick=()=>{if(!ready)return;if(cinematic){stopTour();map.stop();return}cinematic=true;$('cinema').setAttribute('aria-pressed','true');tourStep()};
$('light').onclick=()=>{lightMode=({auto:'day',day:'night',night:'auto'})[lightMode];$('light').textContent='Light: '+lightMode;atmosphere()};
function atmosphere(){const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Rome',hour:'2-digit',hourCycle:'h23'}).format(new Date()));const night=lightMode==='night'||(lightMode==='auto'&&(weather?.is_day===0||(weather?.is_day==null&&(hour<7||hour>=18))));document.body.classList.toggle('nighttime',night);document.body.classList.toggle('raining',Number(weather?.precipitation)>0.1)}
async function syncWeather(){try{const d=await fetchJSON('/api/weather');weather=d.state==='ok'?d.current:null;if(weather){$('weather').textContent=`${Math.round(weather.temperature_2m)}°C · ${Math.round(weather.wind_speed_10m)} km/h wind`;$('marine').textContent=Number.isFinite(d.marine?.wave_height)?`Gulf waves: ${d.marine.wave_height} m · model estimate`:'Sea model unavailable'}else{$('weather').textContent=d.state==='disabled'?'Weather not configured':'Weather unavailable';$('marine').textContent='Sea conditions unavailable'}}catch{weather=null;$('weather').textContent='Weather unavailable';$('marine').textContent='Sea conditions unavailable'}atmosphere()}
async function syncAIS(){try{const d=await fetchJSON('/api/ais');ais=d.features||[];$('aisStatus').textContent=d.message||'AIS unavailable'}catch{ais=[];$('aisStatus').textContent='AIS unavailable'}draw()}
atmosphere();syncWeather();setInterval(syncWeather,600000);setInterval(atmosphere,60000);
