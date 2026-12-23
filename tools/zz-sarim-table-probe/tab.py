import re,sys,os
import os
T=os.environ.get('RL_TABLE_OUT','tools/zz-sarim-table-probe/results')+'/'
def cells(f):
    out={}
    if not os.path.exists(f): return out
    for l in open(f):
        m=re.match(r'\S+\s+(KDF friendly|Sarim friendly)\s+(\d+)\s+(\d+)\s+(\d+)',l)
        if m:
            w,e,d=int(m.group(2)),int(m.group(3)),int(m.group(4)); k='K' if m.group(1)[0]=='K' else 'S'
            out[k]=100*(w if k=='K' else e)/(w+e+d)
        m=re.match(r'\S+ camp (kdf/sarim|sarim/kdf) active:\s+west \((\w+)\) (\d+) / east \((\w+)\) (\d+) / draw (\d+)',l)
        if m:
            n={m.group(2):int(m.group(3)),m.group(4):int(m.group(5))}; tot=n['kdf']+n['sarim']+int(m.group(6))
            out['K' if m.group(1)=='kdf/sarim' else 'S']=100*n['kdf']/tot
    return out
def row(mp,t,seed):
    r=[]
    for a in ('econ','camp','placed'):
        c=cells(T+'%s-%s-%s-%s.txt'%(mp,t,a,seed)); r+= [c.get('K'),c.get('S')]
    return r
if __name__=='__main__':
    mp,seed=sys.argv[1],sys.argv[2]
    print('%-10s | economy K-fr S-fr | camp K-host S-host | placed K-fr S-fr   (KDF share %%, %s, seeds from %s)'%('table',mp,seed))
    for t in sys.argv[3:]:
        r=row(mp,t,seed); f=lambda x:'  -- ' if x is None else '%5.1f'%x
        print('%-10s |       %s %s |      %s  %s |      %s %s'%(t,f(r[0]),f(r[1]),f(r[2]),f(r[3]),f(r[4]),f(r[5])))
