import io, json, time, unittest, zipfile
from datetime import datetime
from unittest.mock import patch
import server

def fixture():
    out=io.BytesIO();now=datetime.now(server.ROMA);date=now.strftime('%Y%m%d');h=now.hour;m=now.minute;s=now.second;start=f'{h:02}:{m:02}:00';end=f'{h+1:02}:{m:02}:59'
    with zipfile.ZipFile(out,'w') as z:
        for name,value in {'routes':'route_id,route_type,route_short_name\nr,1,L1\nb,3,151\nt,0,1\n','trips':'route_id,service_id,trip_id,shape_id\nr,s,trip,shape\n','stops':'stop_id,stop_name,stop_lat,stop_lon\na,A,40.84,14.24\nb,B,40.85,14.25\n','calendar_dates':f'service_id,date,exception_type\ns,{date},1\n','stop_times':f'trip_id,arrival_time,departure_time,stop_id,stop_sequence\ntrip,{start},{start},a,1\ntrip,{end},{end},b,2\n','shapes':'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\nshape,40.84,14.24,1\nshape,40.845,14.245,2\nshape,40.85,14.25,3\n'}.items():z.writestr(name+'.txt',value)
    return server.parse_gtfs(out.getvalue())

class Test(unittest.TestCase):
    def test_schedule(self):
        g=fixture()
        with patch.object(server,'get_gtfs',return_value=g): result=server.rail_data()
        self.assertEqual(result['state'],'ok');self.assertEqual(len(result['features']),1);self.assertEqual(result['features'][0]['properties']['quality'],'scheduled');self.assertEqual(len(result['routes']['features']),1)
    def test_gps_freshness(self):
        now=int(time.time()); payload={'header':{'timestamp':now},'entity':[{'id':str(i),'vehicle':{'position':{'latitude':40.84,'longitude':14.24},'trip':{'routeId':'b'},**({'timestamp':stamp} if stamp else {})}} for i,stamp in enumerate([now-10,now-301,None,now+60])]}
        with patch.multiple(server,PERMITTED=True,CLIENT='test',USE='nonprofit'),patch.object(server,'fetch',return_value=json.dumps(payload).encode()),patch.object(server,'get_gps_catalog',return_value=fixture()): result=server.gps_data()
        self.assertEqual(len(result['features']),1);self.assertEqual(result['features'][0]['properties']['kind'],'bus')
    def test_disabled(self):
        with patch.object(server,'PERMITTED',False):self.assertEqual(server.gps_data()['state'],'disabled')
    def test_shape(self):
        p,_=server.position_on_shape([[14.24,40.84],[14.25,40.85]],[14.24,40.84],[14.25,40.85],.5);self.assertAlmostEqual(p[0],14.245)
    def test_ais_freshness_and_dedup(self):
        now=1000
        def f(stamp,mid='123456789',lng=14.25):
            return server.point(lng,40.8,observed=stamp,mmsi=mid,bearing=90,name='Vessel')
        result=server.normalize_ais(server.fc([f(999),f(950),f(699,'123456780'),f(1001,'123456781'),f(998,'123456782',40),f(998,'bad')]),now)
        self.assertEqual(len(result),1);self.assertEqual(result[0]['properties']['quality'],'ais');self.assertEqual(result[0]['properties']['observed'],999)
    def test_weather_disabled(self):
        with patch.dict(server.os.environ,{'WEATHER_ENABLED':'false'}): self.assertEqual(server.weather_data()['state'],'disabled')
    def test_weather_partial(self):
        with patch.dict(server.os.environ,{'WEATHER_ENABLED':'true'}),patch.object(server,'fetch',side_effect=[b'{"current":{"temperature_2m":15}}',OSError()]):
            self.assertEqual(server.weather_data()['current']['temperature_2m'],15)
    def test_ais_disabled(self):
        with patch.dict(server.os.environ,{'AIS_GEOJSON_URL':'','AIS_SOURCE_NAME':''}): self.assertEqual(server.ais_data()['state'],'disabled')
if __name__=='__main__':unittest.main()
