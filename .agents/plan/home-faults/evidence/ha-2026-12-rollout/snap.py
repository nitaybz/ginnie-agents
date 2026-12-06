import json,glob,urllib.request,subprocess,sys
tok=None
for f in glob.glob('/home/ginnie/ginnie-pc/storage/*'):
  try:
    d=json.load(open(f))
    if d.get('key')=='apps-credentials': tok=d['value']['ginnie-home']['apiToken']
  except Exception: pass
def get(p):
  r=urllib.request.Request('http://localhost:8123'+p,headers={'Authorization':'Bearer '+tok})
  return json.load(urllib.request.urlopen(r,timeout=20))
out={}
try: out['ver']=open('/home/ginnie/ginnie-home/ha/.HA_VERSION').read().strip()
except Exception: out['ver']=None
out['image']=subprocess.run(['docker','inspect','ginnie-home','--format','{{.Image}}'],capture_output=True,text=True).stdout.strip()
out['running']=subprocess.run(['docker','inspect','ginnie-home','--format','{{.State.Running}}'],capture_output=True,text=True).stdout.strip()
try:
  S=get('/api/states'); out['entities']=len(S); out['unavail']=sum(1 for s in S if s['state']=='unavailable')
  E=get('/api/config/config_entries/entry'); bad=sorted(e['domain'] for e in E if e['state'] not in ('loaded','not_loaded') or (e['state']=='not_loaded' and not e.get('disabled_by') and e.get('source')!='ignore'))
  out['entries']=len(E); out['bad_entries']=bad
except Exception as ex: out['api_error']=str(ex)[:120]
print(json.dumps(out))
