# Calcula orbital_sizes.json (tarda cerca de una hora). Necesita: pip install pyscf
#   python3 DOCS/tools/07-orbital_sizes_calc.py      luego: python3 DOCS/tools/07-orbital_sizes.py
import json,numpy as np,sys,os
os.environ['OMP_NUM_THREADS']='1'
from pyscf import gto,scf
from multiprocessing import Pool
HERE=os.path.dirname(os.path.abspath(__file__));OUT=os.path.join(HERE,'orbital_sizes.json')
T=json.load(open(os.path.join(HERE,'../../src/orbital_cache/_atlas/metadata.json')))['scale_table']
A=52.9177
def one(s):
    try:
        m=gto.M(atom=s,basis={s:[[x[0]]+[row[:1+{0:10,1:9,2:7,3:5}[x[0]]] for row in x[1:]] for x in gto.basis.load('ano-rcc',s) if x[0]<=3]},spin=None,verbose=0)
        q=[0]*4;closed=[0]*4;opn=[0]*4;sub={}
        for k,v in T[s].items(): sub[k[:2]]=sub.get(k[:2],0)+v['electrons']
        # por l: capas llenas y lo que queda en las abiertas, en orden de energía (n)
        shells={l:[round(sub[k]) for k in sorted(sub) if k[1]=='spdf'[l]] for l in range(4)}
        L=np.array(['spdfghi'.index([c for c in x[2] if c.isalpha()][0]) for x in m.ao_labels(fmt=None)])
        mf=scf.UHF(m).x2c() ; S=mf.get_ovlp()
        w=[np.where(L==l)[0] for l in range(4)]
        def occ(e,c):
            o=[]
            for sp in (0,1):
                f=np.zeros(len(e[sp]))
                wt=np.array([(np.abs(c[sp][i])**2).sum(0)for i in w]);who=wt.argmax(0)
                for l in range(4):
                    idx=[i for i in np.argsort(e[sp]) if who[i]==l]
                    for k,n in enumerate(shells[l]):
                        a=min(n,2*l+1) if sp==0 else max(0,n-(2*l+1))
                        for i in idx[k*(2*l+1):(k+1)*(2*l+1)]: f[i]=a/(2*l+1)
                o.append(f)
            return np.array(o)
        mf.get_occ=lambda e=None,c=None:occ(mf.mo_energy if e is None else e,mf.mo_coeff if c is None else c)
        # arranque esférico
        h=mf.get_hcore();e,c=mf.eig((h,h),S);o=occ(e,c);dm0=mf.make_rdm1(c,o)
        try:
            from pyscf.scf import atom_hf
            from pyscf.data import elements as E
            cf=[list(x) for x in E.CONFIGURATION];cf[m.atom_charge(0)]=[sum(shells[l]) for l in range(4)]
            r=list(atom_hf.get_atm_nrhf(m,atomic_configuration=cf).values())[0];D=(r[2]*r[3])@r[2].T;dm0=np.array([D/2,D/2])
        except Exception: pass
        # sin mezclar l: promedio esférico del Fock
        eig0=mf.eig
        nr=[len(i)//(2*l+1) for l,i in enumerate(w)]
        def eig(F,S_=None,**kw):
            S_=S if S_ is None else S_
            E_=[];C_=[]
            for f in F:
                ev=np.zeros(len(L));cv=np.zeros((len(L),len(L)));p=0
                for l in range(4):
                    if not len(w[l]): continue
                    ix=w[l].reshape(nr[l],2*l+1);d=2*l+1
                    f_=sum(f[np.ix_(ix[:,k],ix[:,k])] for k in range(d))/d;s_=S_[np.ix_(ix[:,0],ix[:,0])]
                    import scipy.linalg as sl
                    x,y=sl.eigh(f_,s_)
                    for j in range(nr[l]):
                        for k in range(d): ev[p]=x[j]+1e-9*k;cv[ix[:,k],p]=y[:,j];p+=1
                E_.append(ev);C_.append(cv)
            return np.array(E_),np.array(C_)
        mf.eig=eig;mf.max_cycle=200;mf.conv_tol=1e-7
        mf.kernel(dm0)
        e,c=mf.mo_energy,mf.mo_coeff;o=occ(e,c)
        # <r> radial
        r=np.geomspace(1e-5,80,5000);u=np.array([[.36,.48,.8]]);ao=m.eval_gto('GTOval',r[:,None]*u);g=np.gradient(r)
        out={}
        for l in range(4):
            for k,n in enumerate(shells[l]):
                v=t=0
                for sp in (0,1):
                    wt=np.array([(np.abs(c[sp][i])**2).sum(0) for i in w]).argmax(0)
                    idx=[i for i in np.argsort(e[sp]) if wt[i]==l][k*(2*l+1):(k+1)*(2*l+1)]
                    ne=o[sp][idx].sum()
                    if ne<1e-6: continue
                    P=(ao@c[sp][:,idx]).__pow__(2).sum(1)*r*r*g
                    v+=ne*(P*r).sum()/P.sum();t+=ne
                out[f'{l+1+k}{"spdf"[l]}']=float(v/t)
        return s,out,bool(mf.converged)
    except Exception as ex: return s,None,repr(ex)[:120]
if __name__=='__main__':
    if len(sys.argv)>1:
        for s in sys.argv[1:]: print(one(s))
    else:
        R=json.load(open(OUT)) if os.path.exists(OUT) else {}
        with Pool(1) as p:
            for s,o,b in p.imap_unordered(one,sorted([x for x in T if x not in R],key=lambda x:len(T[x]))):
                if o: R[s]=o
                print(s,b,flush=True);json.dump(R,open(OUT,'w'))
