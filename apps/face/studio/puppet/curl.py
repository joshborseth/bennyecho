"""curl.py: him asleep, curled up (drawing made from the golden picture): slow breathing, now and then an ear or the tip of his tail."""
import numpy as np, cv2, os, sys, puppet as P, core as C
from core import S,sm
BOX=(10,30,630,490); FLOOR=455.
if not os.path.exists(P.D+"/curl.npz") or "build" in sys.argv: a=C.cutout("curl"); np.savez(P.D+"/curl.npz",rgb=C.gold(a[0].astype("f4"),(255,285,315,345)),a=a[1])
Z={k:v for k,v in np.load(P.D+"/curl.npz").items()}
def f(x,y,p):
    b=p["breath"]; ey,ex=y,x; w=sm(52,8,np.hypot((x-222)*1.0,(y-128)*.8)); x,y=P.rot(x,y,(228,190),-p["earR"]*13*np.pi/180,w); w=sm(48,8,np.hypot((x-98),(y-296)*1.2)); x,y=P.rot(x,y,(135,300),p["earL"]*12*np.pi/180,w)
    up=np.clip((FLOOR-ey)/390,0,1); back=sm(330,140,ey); x=x+(ex-320)*.016*b*sm(0,.6,up); y=y-b*(3.0*sm(.1,.6,up)+6.0*back*np.exp(-((ex-350)/210)**2)); s=p["squash"]; x=x+(x-320)*.5*s*(1-.3*up); y=FLOOR-(FLOOR-y)*(1-s)
    tail=np.exp(-((ex-175)/75)**2)*sm(350,400,ey)*sm(470,430,ey); return x,y-p["tail"]*5*tail
def frame(pose,k=1.24): p={**P.REST,**pose}; v=C.View(BOX,k); v.lay(Z["rgb"],Z["a"],f,p); return v.out()
if __name__=="__main__":
    bg=np.array([.66,.80,.98]); I=[((r[...,:3]+bg*(1-r[...,3:]))*255).clip(0,255).astype("u1") for r in map(frame,[{},dict(breath=1,earR=1,earL=1,tail=1)])]; cv2.imwrite(P.D+"/c1.png",np.hstack(I))
