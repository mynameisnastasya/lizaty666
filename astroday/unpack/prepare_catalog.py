import geonamescache,sqlite3,re
db=sqlite3.connect('cities.sqlite')
db.executescript('drop table if exists cities;create table cities(id integer primary key,name,aliases,country,region,latitude,longitude,timezone,pop integer);')
for c in geonamescache.GeonamesCache(min_city_population=1000).get_cities().values():
 aliases=list(dict.fromkeys([c['name']]+[a for a in c['alternatenames'] if re.search('[а-яА-ЯёЁ]',a)]))
 db.execute('insert into cities values(?,?,?,?,?,?,?,?,?)',(c['geonameid'],c['name'],'|'+('|'.join(aliases)).casefold().replace('ё','е'),c['countrycode'],c['admin1code'],c['latitude'],c['longitude'],c['timezone'],c['population']))
db.commit()
# Reconcile a fixed set of public reference cities before preview. No form data here.
import urllib.request,urllib.parse,json
for city in ['Кемерово','Москва','Новокузнецк','Санкт-Петербург','Новосибирск','Берлин','Мурманск','Екатеринбург','Казань','Хабаровск','Владивосток','Ханой','Сочи','Красноярск','Томск','Барнаул','Омск','Иркутск','Краснодар','Минск','Алматы','Хошимин']:
 url='https://lizty666-api-stage.up.railway.app/v1/geo/cities?q='+urllib.parse.quote(city)
 for c in json.load(urllib.request.urlopen(url,timeout=15))['cities']:
  if c['name']!=city: continue
  db.execute("insert or ignore into cities values(?,?,?,?,?,?,?,?,?)",(c['id'],city,'|'+city.casefold(),c['countryCode'],c['regionCode'],c['latitude'],c['longitude'],c['timezone'],0))
  db.execute("update cities set name=?,aliases='|'||?||aliases,latitude=?,longitude=?,timezone=? where id=?",(city,city.casefold(),c['latitude'],c['longitude'],c['timezone'],c['id']))
db.commit()
