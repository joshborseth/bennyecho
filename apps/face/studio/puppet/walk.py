"""walk.py: him from the side (drawings made from the golden picture), standing and walking to the right. phase: steps in cycles, go 0..1: how much he walks."""
import numpy as np, cv2, os, sys, puppet as P, core as C
from core import S,sm,mix
BOX=(-15,15,655,492); FLOOR=470.; MID=330.; STRIDE=54.; STANCE=.62
TAIL=[(203,206),(192,212),(182,221),(172,232),(165,243),(161,251),(120,275),(10,275),(10,30),(170,30),(170,190)]
FH=[(206,396.5),(226,387),(241,375),(253,360),(259,350),(268,343),(274,353),(283,360),(290,365),(298,364.5),(306,374),(330,484),(206,484)]
FF=[(440.8,371),(452,366),(458,363),(460.5,368.5),(464,368),(471,363),(478,357),(482,354),(490,349),(540,330),(540,484),(450,484),(456,475.5),(462.8,469),(463.9,460),(460.4,452.6),(454.5,447.4),(447.4,446),(443.5,436),(440.6,420),(439.5,408),(439.6,400),(439.4,385)]
def cool(I):
    h=cv2.cvtColor(I,cv2.COLOR_BGR2HSV); m=((h[...,0]>180)&(h[...,0]<262)&(h[...,1]<.32)).astype("f4"); h[...,1]*=1-.50*m; h[...,2]*=1-.05*m*(h[...,2]<.9); return cv2.cvtColor(h,cv2.COLOR_HSV2BGR)
def build():
    B,a=C.cutout("stand141",seeds=[(443,425),(300,410),(200,420),(480,430)]); W,wa=C.cutout("walk",seeds=[(350,420),(200,420)]); B=cool(C.gold(B.astype("f4"),(530,140,575,180))); W=cool(W.astype("f4"))
    B=C.laplace(B,C.mask([(492,84),(512,87),(512,102),(506,113),(499,113),(492,97)],a.shape)>.3)
    t=C.mask(TAIL,a.shape,.4); cut=np.maximum(C.mask(FH,a.shape,.3),C.mask(FF,a.shape,.3)); ta=wa*t; hid=C.mask([(204,207),(222,215),(210,250),(170,262),(161,250),(182,220)],a.shape); keep=cv2.erode((ta>.9).astype("u1"),np.ones((5,5),"u1")).astype("f4"); near=cv2.GaussianBlur(keep,(0,0),1.5)[...,None]*keep[...,None]; T=np.where((hid>.02)[...,None],W*near+np.array([.29,.27,.265])*(1-near),W)
    ba=a*(1-t)*(1-cut)
    shut=C.laplace(B,C.mask([(488.5,140),(499,131.5),(508,126.5),(516,126.5),(523,131.5),(526,145),(522,155),(514,159.5),(505,158.5),(497,151.5)],a.shape)>.2); shut,_=C.ink(shut,a.copy(),C.spl([(489,141),(497,149),(506,153),(515,153),(524,149)]),2.6); e2=C.mask([(551,131),(555.5,128.5),(558,137),(557.6,149),(551.5,146)],a.shape,.3)[...,None]; shut=shut*(1-e2)+np.array([.79,.76,.74])*e2; shut,_=C.ink(shut,a.copy(),[(550.5,146.5),(554,149.5),(558,150)],1.8)
    np.savez(P.D+"/walk.npz",body=B.astype("f4"),body_a=ba,shut=shut.astype("f4"),tail=T.astype("f4"),tail_a=np.maximum(ta,hid),
        front_a=ba*C.mask([(358,354),(432,354),(438.5,372),(440,400),(444.5,436),(449,445.5),(461,451),(466,460),(464,470),(450,482),(395,482),(364,392)],a.shape,.35),hind_a=ba*C.mask([(120,352),(240,350),(243,372),(225,387),(200,397),(188,402),(188,484),(120,484)],a.shape,.35))
if not os.path.exists(P.D+"/walk.npz") or "build" in sys.argv: build()
Z={k:v for k,v in np.load(P.D+"/walk.npz").items()}
def step(ph):
    """One leg: how far its paw is forward, how high, how much it is tipped; ph 0 = paw comes down in front."""
    ph=ph%1.; 
    if ph<STANCE: u=ph/STANCE; return 1-2*u,0.,-.9*sm(.80,1.,u)
    u=(ph-STANCE)/(1-STANCE); return -1+2*(u*u*(3-2*u)),np.sin(np.pi*u)**1.0*(1-.25*u),-.9*(1-sm(0,.55,u))+.45*np.sin(np.pi*np.clip((u-.45)/.55,0,1))
PH=dict(nh=0.,nf=.25,fh=.5,ff=.75)
def leg(x,y,ex,ey,kind,ph,go,w):
    """Moves the points of one leg; w: how much a point belongs to it."""
    dx,up,tip=step(ph); y0,ya,ax=(350.,441.,152.) if kind=="h" else (342.,447.,430.); u=np.clip((ey-y0)/(ya-y0),0,1); s=.45*u+.55*u*u*(3-2*u)
    a=tip*go*.62; d_=np.hypot(ex-ax-(10 if kind=="f" else 6),ey-ya); pw=sm(ya-10,ya+6,ey)*w*sm(85,42,d_); x2,y2=P.rot(x,y,(ax+(10 if kind=="f" else 6),ya),-a,pw); bend=np.sin(np.pi*np.clip(u,0,1))*up*go*(-13 if kind=="h" else 9)
    return x2+w*(dx*STRIDE*go*s+bend),y2-w*s*up*go*(20 if kind=="h" else 24)-w*s*2.5*go*abs(dx)
def whole(x,y,ex,ey,p):
    c=p["phase"]*2*np.pi; go=p["go"]; above=sm(440,340,ey); bob=-3.2*np.cos(2*c+.6)*go; pitch=.9*np.sin(2*c)*go*np.pi/180; x,y=P.rot(x,y,(300,300),pitch,above); y=y-bob*above-p["breath"]*2.2*np.exp(-((ex-290)/110)**2)*above
    h=sm(330,430,ex)*sm(330,235,ey); x,y=P.rot(x,y,(420,240),(p["nod"]*5+1.6*np.sin(2*c-1.)*go)*np.pi/180,h); y=y+1.6*np.cos(2*c+.2)*go*h; f=np.exp(-((ex-470)/70)**2-((ey-290)/60)**2); x=x+f*(3.5*np.sin(2*c-2.)*go+p["ruff"]*4); y=y+f*2.*np.cos(2*c-1.6)*go
    for (cx,cy),(px,py),e in(((445,62),(452,95),"earL"),((535,58),(520,80),"earR")): x,y=P.rot(x,y,(px,py),p[e]*13*np.pi/180*(1 if e=="earR" else -1),sm(44,8,np.hypot(ex-cx,ey-cy)))
    s=p["squash"]; up=np.clip((FLOOR-y)/380,0,1); return x+(x-MID)*.5*s*(1-.3*up),FLOOR-(FLOOR-y)*(1-s)
def fbody(x,y,p):
    ex,ey=x,y; wh=np.clip((292-ex)/112,0,1); wf=np.clip((ex-282)/96,0,1)*np.clip((535-ex)/95,0,1); x,y=leg(x,y,ex,ey,"h",p["phase"]+PH["nh"],p["go"],wh); x,y=leg(x,y,ex,ey,"f",p["phase"]+PH["nf"],p["go"],wf); return whole(x,y,ex,ey,p)
def far(kind,off):
    def f(x,y,p): ex,ey=x,y; x,y=leg(x,y,ex,ey,kind,p["phase"]+PH["f"+kind],p["go"],1.); return whole(x+mix(off[0]*(2.0 if kind=="h" else 1.3),off[0],p["go"]),y+off[1],ex+off[0],ey+off[1],p)
    return f
FAR=(far("h",(27,-7)),far("f",(33,-7)))
def ftail(x,y,p):
    c=p["phase"]*2*np.pi; h=np.clip(np.hypot(x-190,y-226)/210,0,1.1); a=(p["tail"]*7*h+p["tailtip"]*8*h**2+(3.2*np.sin(c-h*2.4)*p["go"]+1.8*np.sin(p["t"]*1.7-h*2.))*h)*np.pi/180; x2,y2=P.rot(x,y,(190,226),a,1.); d0,d1=whole(np.array([195.]),np.array([226.]),np.array([195.]),np.array([226.]),p); return x2+d0[0]-195,y2+d1[0]-226
def frame(pose,k=1.42):
    p={**P.REST,"phase":0.,"go":0.,**pose}; v=C.View(BOX,k); v.lay(Z["tail"],Z["tail_a"],ftail,p); T=(.86,.845,.835); v.lay(Z["body"],Z["hind_a"],FAR[0],p,T,solo=True); v.lay(Z["body"],Z["front_a"],FAR[1],p,T,solo=True); u=float(np.clip(p["shutL"]*1.6-.4,0,1)); v.lay(Z["body"]*(1-u)+Z["shut"]*u if u>0 else Z["body"],Z["body_a"],fbody,p,solo=True); return v.out()
if __name__=="__main__":
    from multiprocessing import Pool
    L=[{},dict(shutL=1,nod=.5)]+[dict(go=1,phase=i/10) for i in range(10)]
    with Pool(12) as q: R=q.map(frame,L)
    bg=np.array([.66,.80,.98]); I=[((r[...,:3]+bg*(1-r[...,3:]))*255).clip(0,255).astype("u1") for r in R]; cv2.imwrite(P.D+"/wk1.png",cv2.resize(np.vstack([np.hstack(I[j:j+4]) for j in(0,4,8)]),None,fx=.55,fy=.55,interpolation=cv2.INTER_AREA)); cv2.imwrite(P.D+"/wk2.png",np.hstack([I[4][300:],I[7][300:]]))
