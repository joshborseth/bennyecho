"""act.py: turns a list of moments into poses at 30 pictures a second. Goals jump, he follows: eyes first, then the head, then fur, ears and tail swing after it."""
import numpy as np, puppet as P
FPS=30
SPEED=dict(gx=(7,1.),gy=(7,1.),yaw=(1.9,.80),nod=(2.1,.78),roll=(1.7,.74),lean=(1.3,.8),browL=(4,.8),browR=(4,.8),big=(4.5,.7),smile=(3,.9),joy=(5,1.),earL=(5,.45),earR=(5,.45),tail=(.9,.6),squash=(3.4,.42),nose=(6,1.))
class Act:
    def __init__(s,sec): s.n=int(round(sec*FPS)); s.goal={k:[(0.,0.)] for k in SPEED}; s.lid=[]; s.hold=[]; s.syl=[]; s.kick=[]
    def to(s,t,**kw):
        for k,v in kw.items(): s.goal[k].append((t,v))
        return s
    def blink(s,*ts,slow=1.):
        for t in ts: s.lid.append((t,slow))
        return s
    def lids(s,t0,t1,v,ease=.35): s.hold.append((t0,t1,v,ease)); return s          # half closed / closed for a while
    def flick(s,t,ear,a=1.): s.kick.append((t,ear,a)); return s
    def say(s,t,words):
        """words like 'a5 o3 a8 . e4': a/e = open mouth, o = round; number = how far; . = short pause"""
        for w in words.split():
            if w==".": t+=.20; continue
            a=int(w[1:])/10; d=.135+.075*a; s.syl.append((t,d,a,w[0]=="o")); t+=d*.93
        s.end=t; return s
    def poses(s):
        n=s.n; T=np.arange(n)/FPS; sub=8; h=1/FPS/sub; out={}
        for k,(f,z) in SPEED.items():
            g=sorted(s.goal[k]); ts=np.array([a for a,_ in g]); vs=np.array([b for _,b in g]); x=vs[0]; v=0.; w=2*np.pi*f; r=np.zeros(n)
            for i in range(n):
                r[i]=x
                for j in range(sub): goal=vs[np.searchsorted(ts,T[i]+j*h,"right")-1]; v+=(w*w*(goal-x)-2*z*w*v)*h; x+=v*h
            out[k]=r
        lid=np.zeros(n)
        for t,slow in s.lid:
            u=(T-t)/slow; lid=np.maximum(lid,np.interp(u,[-.001,.045,.075,.125,.18,.25,.32],[0,.62,1,1,.55,.15,0]))
        for a,b,v,e in s.hold: lid=np.maximum(lid,v*np.clip(P.sm(a,a+e,T)*(1-P.sm(b-e,b,T)),0,1))
        out["shutL"]=out["shutR"]=np.maximum(lid,np.clip(out["joy"]*1.15,0,1)); m=np.zeros(n); o=np.zeros(n)
        for t,d,a,r in s.syl:
            u=np.clip((T-t)/d,0,1); q=a*np.sin(np.pi*u)**1.2; o=np.where(q>m,float(r),o); m=np.maximum(m,q)
        lk=np.r_[0,np.diff(o)]!=0; out["mouth"]=m; out["oh"]=o; talk=np.convolve(np.r_[np.zeros(7),m,np.zeros(7)],np.hanning(15)/np.hanning(15).sum(),"valid"); out["nod"]=out["nod"]-.30*talk+.10*m; out["yaw"]=out["yaw"]+.10*np.sin(T*2.3)*np.minimum(1,talk*4)
        # small life that never stops
        out["breath"]=.5-.5*np.cos(2*np.pi*T/3.3); out["yaw"]=out["yaw"]+.05*np.sin(T*.9)+.03*np.sin(T*2.1+1); out["roll"]=out["roll"]+.45*np.sin(T*.7+.5); out["nod"]=out["nod"]+.05*np.sin(T*1.1+2)
        for t,e,a in s.kick: u=T-t; out["ear"+e]=out["ear"+e]+np.where(u>0,a*np.exp(-u*9)*np.sin(np.clip(u,0,None)*2*np.pi*5.2)*1.6,0)
        # fur and ears swing after the head
        hx=out["yaw"]*1.0+out["roll"]*.16+out["lean"]*1.2; hy=out["nod"]*.9-out["squash"]*9
        def lag(sig,f,z,gain):
            x=sig[0]; v=0.; r=np.zeros(n); w=2*np.pi*f
            for i in range(n):
                r[i]=(x-sig[i])*gain
                for j in range(sub): c=sig[i]+(sig[min(i+1,n-1)]-sig[i])*j/sub; v+=(w*w*(c-x)-2*z*w*v)*h; x+=v*h
            return r
        out["ruff"]=np.clip(lag(hx,1.5,.38,1.5),-2,2); out["ruffy"]=np.clip(lag(hy,1.7,.4,1.2),-2,2); e=np.clip(lag(out["yaw"]+out["roll"]*.12,2.6,.4,.55),-.6,.6); out["earL"]=out["earL"]-e; out["earR"]=out["earR"]+e
        out["tailtip"]=np.clip(lag(out["tail"],.9,.35,1.1),-1.6,1.6); out["t"]=T
        return [{k:float(v[i]) for k,v in out.items()} for i in range(n)]
