"""lie.py: him lying down. The body is the drawing made from the golden picture, the face is the golden face itself."""
import numpy as np, cv2, os, sys, puppet as P, core as C
from core import S,sm
T=np.array([[.811248811,-.00826154450,13.1343099],[-.0148711081,.861299619,37.1065503]])       # where the golden face sits on the lying drawing
Ti=np.linalg.inv(np.vstack([T,[0,0,1]]))[:2]; FLOOR=440.; BOX=(-20,10,650,485)
FACE=[(126,152),(158,131),(192,141),(214,150),(240,150),(258,131),(300,121),(328,145),(333,200),(320,250),(302,300),(272,332),(200,332),(163,292),(143,240),(126,200)]
TAIL=[(521,240),(524,252),(529,268),(534,284),(527,298),(508,304),(494,314),(476,322),(455,336),(442,350),(439,357),(428,369),(424,378),(440,400),(560,410),(625,360),(625,225),(560,215),(518,225)]
def build():
    B,a=C.cutout("lie"); h,w=a.shape; t=C.mask(TAIL,a.shape,.35); tail_a=a*t; body_a=a*(1-t); keep=cv2.erode((tail_a>.9).astype("u1"),np.ones((5,5),"u1")).astype("f4")
    back=C.mask([(532,262),(538,285),(530,302),(500,312),(470,330),(445,356),(440,362),(438,345),(455,318),(480,300),(505,285),(515,255)],a.shape); near=cv2.GaussianBlur(keep,(0,0),1.5)[...,None]*keep[...,None]; T_=B*near+np.array([.15,.145,.145])*(1-near); T_=np.where((tail_a>.02)[...,None]&(keep<.5)[...,None]&(back<.02)[...,None],B,T_)
    m=cv2.GaussianBlur(cv2.warpAffine((P.fill((1280,1024),np.zeros(2),np.array(FACE,"f8"))),np.hstack([T[:,:2],T[:,2:]*S]).astype("f4"),(w,h),flags=cv2.INTER_AREA),(0,0),4.5)
    np.savez(P.D+"/lie.npz",body=B.astype("f4"),body_a=body_a,tail=T_.astype("f4"),tail_a=np.maximum(tail_a,back),face=m)
if not os.path.exists(P.D+"/lie.npz") or "build" in sys.argv: build()
Z={k:v for k,v in np.load(P.D+"/lie.npz").items()}; TS=np.hstack([T[:,:2],T[:,2:]*S]).astype("f4")
def face(p):
    F=cv2.warpAffine(P.face(p),TS,(1280,1024),flags=cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE); m=Z["face"][...,None]; return Z["body"]*(1-m)+F*m
def breathe(x,y,b,s=0.):
    up=np.clip((FLOOR-y)/300,0,1.1); f=np.exp(-((x-430)/95)**2-((y-210)/85)**2); x=x+(x-250)*.5*s*(1-.3*up); y=y-b*(3.2*sm(0,.5,up)+4.0*f); return x,FLOOR-(FLOOR-y)*(1-s)
def fbody(x,y,p):
    gx,gy=Ti[0,0]*x+Ti[0,1]*y+Ti[0,2],Ti[1,0]*x+Ti[1,1]*y+Ti[1,2]; side=1-sm(285,415,x); neck=sm(470,250,gy); a,b=P.head(gx,gy,{**p,"ruff":p["ruff"]*.6,"ruffy":p["ruffy"]*.5},neck); dx,dy=(a-gx)*side,(b-gy)*side
    x2=x+T[0,0]*dx+T[0,1]*dy; y2=y+T[1,0]*dx+T[1,1]*dy; low=1-sm(385,425,y); x2=x+(x2-x)*low; y2=y+(y2-y)*low; return breathe(x2,y2,p["breath"],p["squash"])
def ftail(x,y,p):
    d=np.clip((600-x)/165,0,1)*sm(250,330,y); a=-(np.clip(p["tail"],-1.2,.35)*7*d**1.3+np.clip(p["tailtip"],-1.2,.35)*6*d**2+1.0*np.sin(p["t"]*1.4-d*2)*d)*np.pi/180; x2,y2=P.rot(x,y,(592,318),a,1.); return breathe(x2,y2,p["breath"]*.25,p["squash"])
def frame(pose,k=1.07/.8253):
    p={**P.REST,**pose}; v=C.View(BOX,k); v.lay(Z["tail"],Z["tail_a"],ftail,p); v.lay(face(p),Z["body_a"],fbody,p); return v.out()
if __name__=="__main__":
    from multiprocessing import Pool
    L=[{},dict(shutL=1,shutR=1,nod=1.,roll=3,breath=1),dict(roll=6,browL=.7,browR=.7,big=.4),dict(mouth=.6,yaw=-.6,gx=-3,tail=1,tailtip=1),dict(shutL=1,shutR=1,joy=1,mouth=.6,roll=-4,tail=-.7,tailtip=-1),dict(shutL=.45,shutR=.45,nod=.5,earL=.4,earR=.4)]
    with Pool(6) as q: R=q.map(frame,L)
    bg=np.array([.66,.80,.98]); I=[((r[...,:3]+bg*(1-r[...,3:]))*255).clip(0,255).astype("u1") for r in R]; cv2.imwrite(P.D+"/l1.png",cv2.resize(np.vstack([np.hstack(I[:3]),np.hstack(I[3:])]),None,fx=.75,fy=.75,interpolation=cv2.INTER_AREA)); cv2.imwrite("l2.png",I[0])
