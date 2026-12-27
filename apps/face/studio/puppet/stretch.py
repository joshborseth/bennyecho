"""stretch.py: his long stretch after a nap (drawing made from the golden picture). stretch 0..1.2: how far he reaches."""
import numpy as np, cv2, os, sys, puppet as P, core as C
from core import S,sm
BOX=(5,0,655,510); FLOOR=470.
TAIL=[(145,226),(137,232),(130,240),(124,249),(119,258),(114,270),(110,283),(95,290),(40,290),(30,0),(210,0),(200,150),(160,170),(150,200)]
def build():
    B,a=C.cutout("stretch",seeds=[(500,424)]); B=C.gold(B.astype("f4"),(485,280,530,325)); dm=C.mask(np.array([556.8,435.5])+9*np.stack([np.cos(np.linspace(0,6.2,30)),np.sin(np.linspace(0,6.2,30))],1),a.shape,.6)[...,None]*(np.arange(a.shape[0])[:,None,None]/S<444.5); B=B*(1-dm)+np.array([1.,.985,.98],"f4")*dm
    t=C.mask(TAIL,a.shape,.4); hid=C.mask([(146,226),(170,235),(165,262),(140,282),(110,284),(119,256),(130,239)],a.shape); ta=a*t; keep=cv2.erode((ta>.9).astype("u1"),np.ones((5,5),"u1")).astype("f4"); near=cv2.GaussianBlur(keep,(0,0),1.5)[...,None]*keep[...,None]; T=np.where((hid>.02)[...,None],B*near+np.array([.36,.33,.32])*(1-near),B)
    np.savez(P.D+"/stretch.npz",body=B.astype("f4"),body_a=a*(1-t),tail=T.astype("f4"),tail_a=np.maximum(ta,hid))
if not os.path.exists(P.D+"/stretch.npz") or "build" in sys.argv: build()
Z={k:v for k,v in np.load(P.D+"/stretch.npz").items()}
def f(x,y,p):
    u=p["stretch"]-1; ex,ey=x,y; hips=sm(330,140,ex)*sm(400,300,ey); fr=sm(300,520,ex); h=sm(360,430,ex)*sm(420,330,ey); b=p["breath"]
    x=x+u*(26*fr-12*sm(320,120,ex)*sm(410,330,ey)); y=y-u*(16*hips)+u*8*sm(280,400,ex)*sm(440,300,ey); x,y=P.rot(x,y,(440,340),(p["nod"]*4+p["roll"]*.6)*np.pi/180,h); y=y-b*2.5*np.exp(-((ex-270)/110)**2)*sm(400,230,ey)
    for (cx,cy),(px,py),e in(((462,196),(462,225),"earL"),((555,222),(535,235),"earR")): x,y=P.rot(x,y,(px,py),p[e]*14*np.pi/180*(1 if e=="earR" else -1),sm(42,8,np.hypot(ex-cx,ey-cy)))
    s=p["squash"]; up=np.clip((FLOOR-y)/300,0,1); x=x+(x-300)*.5*s*(1-.3*up); return x,FLOOR-(FLOOR-y)*(1-s)
def ft(x,y,p):
    h=np.clip((262-y)/235,0,1.1); a=(p["tail"]*8*h+p["tailtip"]*9*h**2+2.*np.sin(p["t"]*2.2-h*2.2)*h)*np.pi/180; x2,y2=P.rot(x,y,(135,250),a,1.); d0,d1=f(np.array([140.]),np.array([250.]),p); return x2+d0[0]-140,y2+d1[0]-250
def frame(pose,k=1.6): p={**P.REST,"stretch":1.,**pose}; v=C.View(BOX,k); v.lay(Z["tail"],Z["tail_a"],ft,p); v.lay(Z["body"],Z["body_a"],f,p); return v.out()
if __name__=="__main__":
    bg=np.array([.66,.80,.98]); I=[((r[...,:3]+bg*(1-r[...,3:]))*255).clip(0,255).astype("u1") for r in [frame(q,1.) for q in({},dict(stretch=0.),dict(stretch=1.3,tail=1,earR=1),dict(stretch=.5,tail=-1,tailtip=-1))]]; cv2.imwrite(P.D+"/st1.png",np.vstack([np.hstack(I[:2]),np.hstack(I[2:])]))
