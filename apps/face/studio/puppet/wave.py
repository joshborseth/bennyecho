"""wave.py: him sitting with one paw raised. The gap under the paw is his own thigh fur drawn on to the left, and a hind paw; the raised arm comes from its own drawing."""
import numpy as np, cv2, os, sys, puppet as P, core as C
from core import S,sm
ARM=[(337,392),(348,400),(358,404),(370,408.5),(385,409),(394,405),(402.5,395.5),(411,383),(420,368),(424,355),(428,340),(432,325),(436,308),(442,292),(447,280),(452,268),(455.5,257),(457,250),(456,240),(454,231),(454,225),(450,220),(443,217.5),(437,219),(434,214),(430,208.5),(423,205.5),(415,206),(408,209),(402.5,215),(397,217.5),(391,216),(386,221),(380.5,226),(376,232),(373.2,243),(372.2,255),(372,267),(369,275),(361,281),(351,290),(344,300),(338.4,312),(335.7,325),(335.7,390)]
PAW=[(288.5,597),(290.5,606),(295.5,613.5),(305,618.5),(313,620),(320,621.5),(336,622),(350,618),(361,614.5),(367,607),(368.8,600),(366.8,589.5),(359,579),(350,576),(336,576.3),(325,575),(316,578.5),(303,581.5),(292,589)]
LEG=[(383,458),(372,472),(361,482),(350,494),(340,505),(324,519),(313,531),(302,541),(289,550),(288.5,597)]+PAW[1:12]+[(359,579),(359.5,567),(363.5,553),(369.5,537),(379,519),(386,501),(391.5,490),(388,474),(385,462)]
def build():
    G=P.Z["body"].copy(); a=P.Z["body_a"].copy(); H,W=a.shape; X=np.arange(W)/S; Y=np.arange(H)/S; g=lambda pts:np.interp(Y,*zip(*sorted((y,x) for x,y in pts)))
    xb=g([(384.5,459),(372.5,473),(362.5,482.5),(351.5,495.5),(341.5,506.5),(325.5,520.5),(314.5,532.5),(303.5,542.5),(290,551),(289,560),(289,600)]); xs=g([(406,440),(400,460),(395,480),(394,490),(390,500),(382,520),(373,538),(367.5,553),(363.5,568),(363,580),(369.5,588),(369.5,600)]); x1=428.
    t=np.clip((x1-X[None])/(x1-xb[:,None]),0,1); src=np.where((X[None]>=xb[:,None])&(X[None]<x1),X[None]+(xs-xb)[:,None]*t**1.5,X[None]); my=np.repeat((np.arange(H,dtype="f4"))[:,None],W,1); N=cv2.remap(G,(src*S).astype("f4"),my,cv2.INTER_CUBIC).clip(0,1); na=cv2.remap(a,(src*S).astype("f4"),my,cv2.INTER_LINEAR)
    tuft=C.mask([(383.5,459),(391,440),(404,440),(391.5,492),(388.5,489)],a.shape,.3)[...,None]; N=N*(1-tuft)+G*tuft; reg=C.mask([(384,458),(362,482),(341,506),(314,532),(289,551),(287,600),(284,632),(372,632),(430,600),(430,540),(405,440)],a.shape); na=np.where(reg>0,na,a); N=np.where(reg[...,None]>0,N,G)
    low=np.arange(H)[:,None]/S; na=np.where((reg>0)&(low>594)&(np.arange(W)[None]/S<372),0,na); N,na=C.ink(N,na,[(286,595),(294,593.5),(305,591.5),(330,590),(366,589.6)],2.4)
    # hind paw, a little smaller, in the shade
    M=np.float32([[.80,0,(330*(1-.80)+0)*S],[0,.80,(616*(1-.80)-2)*S]]); pm=cv2.warpAffine(C.mask(PAW,a.shape),M,(W,H),flags=cv2.INTER_AREA); pc=cv2.warpAffine(G,M,(W,H),flags=cv2.INTER_AREA)*np.array([.985,.965,.955]); N=N*(1-pm[...,None])+pc*pm[...,None]; na=np.maximum(na,pm)
    A,_=C.cutout("paw",W=512,H=640); am=C.mask(ARM,a.shape,.3)
    for q in([(403,247.5),(408,245.6),(412.5,246.4),(417,245.2),(421.5,246.5),(420,254),(411,256.6),(403,253.5)],[(424.5,252.5),(428,257),(434,260.2),(440.5,258.6),(443.5,259),(441.5,265),(431,267.5),(424,263)]): w=C.mask(q,a.shape,.25)[...,None]; A=A*(1-w)+np.array([1.,.995,.99],"f4")*w
    lm=C.mask(LEG,a.shape,.3)*a; sw=C.mask([(384,456),(362,480),(341,504),(314,530),(288,549),(284,600),(284,632),(372,632),(432,600),(432,540),(406,440)],a.shape,.5)
    np.savez(P.D+"/wave.npz",rgb=N.astype("f4"),a=na.astype("f4"),sw=sw,arm=A.astype("f4"),arm_a=am,leg=G,leg_a=lm.astype("f4"))
if not os.path.exists(P.D+"/wave.npz") or "build" in sys.argv: build()
Z={k:v for k,v in np.load(P.D+"/wave.npz").items()}
def off(p,x,y): a,b=P.fwd(np.array([float(x)]),np.array([float(y)]),p); return a[0]-x,b[0]-y
def farm(x,y,p):
    u=p["arm"]; s=sm(.3,1.,u); d=off(p,372,398); k=.72+.28*s; e=(370,396); x,y=e[0]+(x-e[0])*k,e[1]+(y-e[1])*k; t=np.clip((400-y)/170,0,1); a=((1-s)*88+p["armwave"]*(5+9*t))*np.pi/180; x,y=P.rot(x,y,e,a,1.); return x+d[0],y+d[1]
def iarm(x,y,p):
    s=sm(.3,1.,p["arm"]); d=off(p,372,398); k=.72+.28*s; e=(370,396); x,y=P.rot(x-d[0],y-d[1],e,-((1-s)*88+p["armwave"]*9)*np.pi/180,1.); return e[0]+(x-e[0])/k,e[1]+(y-e[1])/k
def fleg(x,y,p):
    u=min(1,p["arm"]/.3); d=off(p,385,468); e=(385,468); k=1-.30*u; x,y=e[0]+(x-e[0])*k,e[1]+(y-e[1])*k; x,y=P.rot(x,y,e,-52*u*np.pi/180,1.); return x+d[0],y+d[1]
def frame(pose,k=1.07):
    p={**P.REST,"arm":0.,"armwave":0.,**pose}
    if p["arm"]<=0: return P.frame(p,k)
    F=P.face(p); m=Z["sw"][...,None]; F=F*(1-m)+Z["rgb"]*m; A=P.Z["body_a"]*(1-Z["sw"])+Z["a"]*Z["sw"]; v=C.View((P.X0,P.Y0,P.X1,P.Y1),k); v.lay(P.Z["tail"],P.Z["tail_a"],P.ftail,p); v.lay(F,A,P.fwd,p)
    if p["arm"]<.3: v.lay(Z["leg"],Z["leg_a"],fleg,p)
    else: v.lay(Z["arm"],Z["arm_a"],farm,p,inv=iarm)
    return v.out()
if __name__=="__main__":
    from multiprocessing import Pool
    L=[dict(arm=.12),dict(arm=.27),dict(arm=.5),dict(arm=.75,mouth=.3),dict(arm=1,mouth=.6,smile=.6),dict(arm=1,armwave=1,shutL=1,shutR=1,joy=1,mouth=.5,roll=-4),dict(arm=1,armwave=-1,roll=4),{}]
    with Pool(8) as q: R=q.map(frame,L)
    bg=np.array([.66,.80,.98]); I=[((r[...,:3]+bg*(1-r[...,3:]))*255).clip(0,255).astype("u1") for r in R]; cv2.imwrite(P.D+"/w1.png",cv2.resize(np.vstack([np.hstack(I[:4]),np.hstack(I[4:])]),None,fx=.8,fy=.8,interpolation=cv2.INTER_AREA)); cv2.imwrite(P.D+"/w2.png",I[4])
