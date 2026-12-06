import json,sys,collections
def load(f):
  d={}
  for l in open(f):
    l=l.strip()
    if not l: continue
    n,_,j=l.partition(' ')
    try: d[n]=json.loads(j)
    except Exception: d[n]={'err':j[:150]}
  return d
b=load('before.txt'); a=load(sys.argv[1]); bad=0
for n in sorted(a):
  x=a[n]; y=b.get(n,{})
  if 'err' in x or 'api_error' in x or x.get('running')!='true': print('PROBLEM',n,x); bad+=1; continue
  if x.get('entities',0) < 0.8*y.get('entities',1): print('STILL-LOADING',n,x.get('entities'),'of',y.get('entities')); bad+=1; continue
  new=collections.Counter(x.get('bad_entries',[]))-collections.Counter(y.get('bad_entries',[]))
  jump=x.get('unavail',0)-y.get('unavail',0)
  flag='NEW-FAIL' if new else ('UNAVAIL+' if jump>max(15,0.1*y.get('entities',0)) else 'ok')
  if flag!='ok': bad+=1
  print(flag,n,x.get('ver'),'unavail',y.get('unavail'),'->',x.get('unavail'),'newfail',dict(new))
sys.exit(1 if bad else 0)
