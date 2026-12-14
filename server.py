"""Napoli Viva: dependency-free HTTP server and GTFS adapters."""
import csv, io, json, math, os, threading, time, urllib.request, zipfile
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT=Path(__file__).parent
ROMA=ZoneInfo('Europe/Rome')
STATIC=os.getenv('GTFS_URL','https://www.anm.it/google/google-transit.zip')
PROXY=os.getenv('GPS_URL','https://proxy.busone.app/anm/gtfs-rt/vehicle-positions.json')
CLIENT=os.getenv('BUSONE_CLIENT','').strip()
USE=os.getenv('BUSONE_USE','nonprofit').strip()
PERMITTED=os.getenv('BUSONE_ENABLED','').lower() in ('true','1','yes')
LOCKS=defaultdict(threading.RLock)
CACHE={}

def cached(key, ttl, fn):
    with LOCKS[key]:
        hit=CACHE.get(key)
        if hit and time.monotonic()-hit[0]<ttl:return hit[1]
        value=fn();CACHE[key]=(time.monotonic(),value);return value

def fetch(url, headers=None, limit=70_000_000):
    req=urllib.request.Request(url,headers={'User-Agent':'NapoliViva/1.0',**(headers or {})})
    with urllib.request.urlopen(req,timeout=12) as res:
        data=res.read(limit+1)
    if len(data)>limit:raise ValueError('Upstream response too large')
    return data

def bus_headers():return {'X-BusOne-Client':CLIENT,'X-BusOne-Use':USE}
def rows(z,name):
    if name not in z.namelist():return iter(())
    return csv.DictReader(io.TextIOWrapper(z.open(name),encoding='utf-8-sig',newline=''))
def kind(t):
    try:t=int(t)
    except (ValueError,TypeError):return 'unknown'
    if t in (0,900,901,902,903,904,905,906):return 'tram'
    if t in (1,2,5,6,7,1400) or 100<=t<=199 or 400<=t<=699:return 'metro'
    if t in (3,11) or 700<=t<=799 or t==800:return 'bus'
    return 'unknown'
def point(lng,lat,**p):return {'type':'Feature','geometry':{'type':'Point','coordinates':[lng,lat]},'properties':p}
def fc(f=()):return {'type':'FeatureCollection','features':list(f)}
def local(lng,lat):return 13.95<=lng<=14.65 and 40.55<=lat<=41.05
def seconds(s):
    if not s:return None
    try:
        h,m,x=map(int,s.split(':'));return h*3600+m*60+x
    except (ValueError,TypeError):return None

def parse_gtfs(data):
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        routes={r['route_id']:r for r in rows(z,'routes.txt')}
        trips={r['trip_id']:r for r in rows(z,'trips.txt')}
        stations={r['stop_id']:r for r in rows(z,'stops.txt')}
        cal=list(rows(z,'calendar.txt'));exceptions=list(rows(z,'calendar_dates.txt'))
        railtrips={i:t for i,t in trips.items() if kind(routes.get(t['route_id'],{}).get('route_type'))=='metro'}
        times=defaultdict(list)
        for r in rows(z,'stop_times.txt'):
            if r['trip_id'] not in railtrips:continue
            s=stations.get(r['stop_id']); a=seconds(r.get('arrival_time'));d=seconds(r.get('departure_time'))
            if not s or a is None or d is None:continue
            try:p=[float(s['stop_lon']),float(s['stop_lat'])];seq=int(r['stop_sequence'])
            except (ValueError,KeyError):continue
            times[r['trip_id']].append((seq,a,d,p,r['stop_id']))
        for t in times.values():t.sort()
        ids={t.get('shape_id') for t in railtrips.values() if t.get('shape_id')}
        shapes=defaultdict(list)
        for r in rows(z,'shapes.txt'):
            if r['shape_id'] not in ids:continue
            try:shapes[r['shape_id']].append((int(r['shape_pt_sequence']),[float(r['shape_pt_lon']),float(r['shape_pt_lat'])]))
            except (ValueError,KeyError):continue
        shapes={k:[p for _,p in sorted(v)] for k,v in shapes.items()}
        return {'routes':routes,'trips':trips,'stations':stations,'cal':cal,'exceptions':exceptions,'railtrips':railtrips,'times':times,'shapes':shapes}

def load_gtfs():
    file=os.getenv('GTFS_FILE')
    if file:return parse_gtfs(Path(file).read_bytes())
    headers=bus_headers() if 'proxy.busone.app' in STATIC and CLIENT and PERMITTED else {}
    if 'proxy.busone.app' in STATIC and not headers:raise ValueError('BusOne GTFS requires configuration')
    return parse_gtfs(fetch(STATIC,headers))
def get_gtfs():return cached('gtfs',21600,load_gtfs)
def get_gps_catalog():
    url=os.getenv('GPS_GTFS_URL','https://proxy.busone.app/anm/gtfs.zip')
    def load():
        data=fetch(url,bus_headers() if 'proxy.busone.app' in url else {})
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            return {'routes':{r['route_id']:r for r in rows(z,'routes.txt')},'trips':{r['trip_id']:r for r in rows(z,'trips.txt')}}
    return cached('gps-catalog',21600,load)

def active_services(g,day):
    key=day.strftime('%Y%m%d');weekday=day.strftime('%A').lower()
    result={r['service_id'] for r in g['cal'] if r['start_date']<=key<=r['end_date'] and r.get(weekday)=='1'}
    for r in g['exceptions']:
        if r['date']==key:
            if r['exception_type']=='1':result.add(r['service_id'])
            elif r['exception_type']=='2':result.discard(r['service_id'])
    return result

def route_label(r):return r.get('route_short_name') or r.get('route_long_name') or r.get('route_id') or ''
def gps_data():
    if not (PERMITTED and CLIENT and USE in ('personal','nonprofit','commercial')):return {'state':'disabled','message':'Enable the identified BusOne feed on the server. No invented live vehicles.','features':[]}
    try:
        data=json.loads(fetch(PROXY,bus_headers(),15_000_000));g=None
        # Match identifiers only when a matching provider GTFS is available.
        try:g=get_gps_catalog()
        except Exception:pass
        out=[]; now=time.time(); head=data.get('header',{}); feedtime=float(head.get('timestamp') or 0)
        for entity in data.get('entity',data.get('entities',[])):
            v=entity.get('vehicle') or {}; pos=v.get('position') or {};trip=v.get('trip') or {};rid=trip.get('routeId') or trip.get('route_id');tid=trip.get('tripId') or trip.get('trip_id')
            try:
                lng=float(pos['longitude']);lat=float(pos['latitude']);stamp=float(v.get('timestamp') or 0);bearing=float(pos.get('bearing') or 0)
            except (ValueError,TypeError,KeyError):continue
            # Feed timestamp is not evidence that an individual vehicle was recently observed.
            if not local(lng,lat) or not 0<=now-stamp<=300:continue
            tr=(g['trips'].get(tid) or {}) if g else {};rid=rid or tr.get('route_id'); r=g['routes'].get(rid,{}) if g else {}; k=kind(r.get('route_type'))
            out.append(point(lng,lat,kind=k,model=k,name={'bus':'ANM bus / trolleybus','tram':'ANM tram','metro':'Rail vehicle','unknown':'ANM vehicle (type unverified)'}[k],route=route_label(r) or rid or '',destination=tr.get('trip_headsign',''),bearing=bearing,observed=stamp,quality='gps',vehicle_id=str((v.get('vehicle') or {}).get('id') or entity.get('id',''))))
        return {'state':'ok','message':'BusOne / ANM · GPS observations ≤5 min old. Unmatched vehicles are gray.','feed_timestamp':feedtime,'features':out}
    except Exception as e:
        print('GPS:',e,flush=True);return {'state':'error','message':'GPS feed temporarily unavailable.','features':[]}

def metric(a,b):return math.hypot((a[0]-b[0])*84400,(a[1]-b[1])*111100)
def bearing(a,b):return math.degrees(math.atan2((b[0]-a[0])*84400,(b[1]-a[1])*111100))
def interpolate(a,b,f):return [a[0]+(b[0]-a[0])*f,a[1]+(b[1]-a[1])*f]
def position_on_shape(shape,a,b,f):
    # Snap station positions to nearest vertices; reject distant or reversed matches.
    if len(shape)<2:return interpolate(a,b,f),bearing(a,b)
    i=min(range(len(shape)),key=lambda i:metric(shape[i],a));j=min(range(len(shape)),key=lambda j:metric(shape[j],b))
    if i==j or metric(shape[i],a)>350 or metric(shape[j],b)>350:return interpolate(a,b,f),bearing(a,b)
    seg=shape[i:j+1] if i<j else list(reversed(shape[j:i+1]));lengths=[metric(x,y) for x,y in zip(seg,seg[1:])];m=sum(lengths)*f
    for x,y,n in zip(seg,seg[1:],lengths):
        if n>0 and m<=n:return interpolate(x,y,m/n),bearing(x,y)
        m-=n
    return seg[-1],bearing(seg[-2],seg[-1])

def rail_data():
    try:g=get_gtfs()
    except Exception as e:
        print('GTFS:',e,flush=True);return {'state':'error','message':'ANM timetable unavailable; rail estimates hidden.','features':[]}
    now=datetime.now(ROMA);today=now.date();yesterday=today-timedelta(days=1);s=now.hour*3600+now.minute*60+now.second
    active=[(s,active_services(g,today)),(s+86400,active_services(g,yesterday))];out=[];route_features=[];station_features=[];seen=set();station_ids=set()
    for tid,t in g['railtrips'].items():
        times=g['times'].get(tid,[]);r=g['routes'][t['route_id']];label=route_label(r);shape=g['shapes'].get(t.get('shape_id'),[])
        if not times:continue
        if not any(t['service_id'] in services for _,services in active):continue
        color=r.get('route_color','');color='#'+color if len(color)==6 and all(c in '0123456789abcdefABCDEF' for c in color) else '#427da0'
        key=(t['route_id'],t.get('shape_id') or tuple(x[4] for x in times));
        if key not in seen:
            seen.add(key);line=shape or [x[3] for x in times]
            if len(line)>1:route_features.append({'type':'Feature','geometry':{'type':'LineString','coordinates':line},'properties':{'route':label,'color':color,'quality':'scheduled','geometry_quality':'GTFS shape' if shape else 'stop-to-stop schematic'}})
        for _,_,_,p,sid in times:
            if sid not in station_ids:
                station_ids.add(sid)
                if local(*p):station_features.append(point(*p,label=g['stations'][sid].get('stop_name','Station'),quality='station'))
        for clock,services in active:
            if t['service_id'] not in services or not times[0][1]<=clock<=times[-1][2]:continue
            pos=None;hd=0
            for i,(_,a,d,p,_) in enumerate(times):
                if a<=clock<=d:pos=p;hd=bearing(p,times[i+1][3]) if i+1<len(times) else 0;break
                if i+1<len(times):
                    _,na,_,np,_=times[i+1]
                    if d<clock<na:pos,hd=position_on_shape(shape,p,np,(clock-d)/(na-d));break
            if pos and local(*pos):out.append(point(*pos,kind='metro',model='metro',quality='scheduled',name='Scheduled rail / funicular',route=label,destination=t.get('trip_headsign',''),bearing=hd))
    return {'state':'ok','message':('ANM GTFS · rail positions estimated from active schedules; not GPS.' if any(v for _,v in active) else 'No active services in the current GTFS calendar.'),'features':out,'routes':fc(route_features),'stops':fc(station_features)}

def weather_data():
    if os.getenv('WEATHER_ENABLED','').lower() not in ('1','true','yes'):
        return {'state':'disabled'}
    try:
        url=os.getenv('WEATHER_URL','https://api.open-meteo.com/v1/forecast?latitude=40.84&longitude=14.25&current=temperature_2m,precipitation,weather_code,wind_speed_10m,is_day&timezone=Europe%2FRome')
        marine=os.getenv('MARINE_URL','https://marine-api.open-meteo.com/v1/marine?latitude=40.79&longitude=14.25&current=wave_height&timezone=Europe%2FRome')
        current=json.loads(fetch(url,limit=1_000_000))['current']
        try: sea=json.loads(fetch(marine,limit=1_000_000))['current']
        except Exception: sea={}
        return {'state':'ok','current':current,'marine':sea,'source':'Open-Meteo (model estimates)'}
    except Exception:
        return {'state':'error'}

def normalize_ais(data,now):
    """Provider-neutral GeoJSON, with explicit Unix observation times; reject stale points."""
    out={}
    for f in data.get('features',[]):
        try:
            if f['geometry']['type']!='Point':continue
            lng,lat=map(float,f['geometry']['coordinates'][:2]);p=f['properties']
            observed=float(p['observed']);mmsi=str(p['mmsi']);hd=float(p.get('bearing',0))
            if not (math.isfinite(hd) and 0<=hd<360 and 0<=now-observed<=300 and 13.95<=lng<=14.65 and 40.55<=lat<=40.9 and len(mmsi)==9 and mmsi.isdigit()):continue
            if mmsi in out and out[mmsi]['properties']['observed']>=observed:continue
            out[mmsi]=point(lng,lat,kind='boat',model='ferry',quality='ais',observed=observed,bearing=hd,name=str(p.get('name') or 'AIS vessel')[:100],mmsi=mmsi)
        except (KeyError,ValueError,TypeError,AttributeError):continue
    return list(out.values())

def ais_data():
    url=os.getenv('AIS_GEOJSON_URL','');source=os.getenv('AIS_SOURCE_NAME','')
    if not url or not source:return {'state':'disabled','features':[],'message':'AIS not configured; boats are decorative.'}
    try:
        token=os.getenv('AIS_BEARER_TOKEN','');headers={'Authorization':'Bearer '+token} if token else {}
        data=json.loads(fetch(url,headers,5_000_000));return {'state':'ok','features':normalize_ais(data,time.time()),'message':'AIS: '+source+' · observations ≤5 min old.'}
    except Exception:return {'state':'error','features':[],'message':'AIS unavailable; boats are decorative.'}

class Handler(SimpleHTTPRequestHandler):
    def __init__(self,*args,**kw):super().__init__(*args,directory=str(ROOT/'public'),**kw)
    def do_GET(self):
        path=self.path.split('?')[0]
        if path not in ('/api/live','/api/rail','/api/weather','/api/ais','/health'):return super().do_GET()
        data=({'ok':True} if path=='/health' else cached('live',18,gps_data) if path=='/api/live' else cached('rail',18,rail_data) if path=='/api/rail' else cached('weather',600,weather_data) if path=='/api/weather' else cached('ais',18,ais_data));body=json.dumps(data,ensure_ascii=False,separators=(',',':')).encode();self.send_response(200);self.send_header('Content-Type','application/json; charset=utf-8');self.send_header('Cache-Control','no-store');self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
if __name__=='__main__':
    port=int(os.getenv('PORT','8000'));print(f'Napoli Viva: http://localhost:{port}',flush=True);ThreadingHTTPServer(('0.0.0.0',port),Handler).serve_forever()
