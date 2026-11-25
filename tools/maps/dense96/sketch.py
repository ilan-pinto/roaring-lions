import os, tempfile
import json,sys
k=sys.argv[1]; m=json.load(open(os.path.join(os.environ.get('DENSE96_OUT', os.path.join(tempfile.gettempdir(),'dense96-out')), f'{k}.json'))); j=m['json']; rows=j['rows']; el=j['elevation']
pri='hps=^db r n o 1 2 .'.replace(' ','')
cam=m['rules']['ends']
seats=[tuple(j['markers']['versus_0']),tuple(j['markers']['versus_1'])]
camps=[tuple(cam['friendly']['camp']['at']),tuple(cam['hostile']['camp']['at'])]
out=[]
hdr='    '+''.join(str((i*2)//10%10) if i%5==0 else ' ' for i in range(48))
print('     x: one character = 2x2 tiles; column c covers x = 2c, 2c+1')
for cy in range(48):
  line=''
  for cx in range(48):
    cells=[(2*cx+a,2*cy+b) for a in (0,1) for b in (0,1)]
    if any(c in seats for c in cells): line+='S'; continue
    if any(c in camps for c in cells): line+='C'; continue
    syms=[rows[y][x] for x,y in cells]
    best=min(syms,key=lambda c: pri.index(c) if c in pri else 99)
    line+=best
  out.append(f'{2*cy:3d} {line}')
print('\n'.join(out))
print()
print('elevation, one digit = 4x4 tiles (rounded mean)')
for cy in range(24):
  line=''
  for cx in range(24):
    v=[int(el[4*cy+b][4*cx+a]) for a in range(4) for b in range(4)]
    line+=str(round(sum(v)/16))
  print(f'{4*cy:3d} {line}')
