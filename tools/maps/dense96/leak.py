import os, tempfile
import json,sys
from collections import deque
k=sys.argv[1]; m=json.load(open(os.path.join(os.environ.get('DENSE96_OUT', os.path.join(tempfile.gettempdir(),'dense96-out')), f'{k}.json'))); j=m['json']; rows=j['rows']; N=96
block=set('^b d=shpm#~'.replace(' ',''))
def vb(x,y): return rows[y][x] in block
plug=set()
for c in (m.get('crossings') or []):
  if 'marker' in c:
    mx,my=j['markers'][c['marker']]; r=c.get('radius',4)
    for y in range(my-r,my+r+1):
      for x in range(mx-r,mx+r+1): plug.add((x,y))
  else:
    zx,zy,zw,zh=j['zones'][c['zone']]
    for y in range(zy,zy+zh):
      for x in range(zx,zx+zw): plug.add((x,y))
s0=tuple(j['markers']['versus_0']); s1=tuple(j['markers']['versus_1'])
prev={s0:None}; q=deque([s0])
while q:
  x,y=q.popleft()
  if (x,y)==s1: break
  for dx in (-1,0,1):
    for dy in (-1,0,1):
      if not dx and not dy: continue
      a,b=x+dx,y+dy
      if not(0<=a<N and 0<=b<N) or (a,b) in prev or vb(a,b) or (a,b) in plug: continue
      if dx and dy and (vb(x+dx,y) or vb(x,y+dy)): continue
      prev[(a,b)]=(x,y); q.append((a,b))
if s1 not in prev: print('sealed'); sys.exit()
p=s1; path=[]
while p: path.append(p); p=prev[p]
path=path[::-1]
print(len(path), [t for t in path if abs(t[0]+t[1]-95)<=2 or abs(t[0]-t[1])<=2][:40])
print(path[::4])
