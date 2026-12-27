"""core.py: cut a drawing out of its peach room, bend it, lay it down. Coordinates: px of the original drawing; S px each in the masters."""
import cv2, numpy as np
from where import ART
import puppet as P
from parts import poly, spl, laplace
S=2; G4=ART+"/"; sm=P.sm; mix=P.mix
def cutout(name,seeds=(),W=640,H=512):
    """-> colours (H*S, W*S, 3) and alpha; seeds: peach pockets inside him, e.g. between the legs"""
    b=cv2.imread(f"{G4}{name}4.png"); f=b.astype("f4")/255; hsv=cv2.cvtColor(f,cv2.COLOR_BGR2HSV); h,s,v=hsv[...,0],hsv[...,1],hsv[...,2]; bg=(s>.13)&((h<42)|(h>345))&(v>.55); HH,WW=bg.shape
    n,l,st,_=cv2.connectedComponentsWithStats(bg.astype("u1"),connectivity=4); rim=np.r_[l[3],l[-4],l[:,3],l[:,-4]]; ids=set(np.unique(rim))|{l[int(y*4),int(x*4)] for x,y in seeds}; ids-={0}; cat=~np.isin(l,list(ids))
    out=(~cat).astype("u1"); glow=((s>.022)&(v>.72)&((h<62)|(h>330)))                 # the pale glow outside his ink line belongs to the wall
    for _ in range(9): out=np.maximum(out,cv2.dilate(out,np.ones((3,3),"u1"))&glow)
    cat=out==0
    n,l,st,_=cv2.connectedComponentsWithStats(cat.astype("u1"),connectivity=8); cat=(l==1+st[1:,4].argmax()).astype("u1"); cat=cv2.morphologyEx(cat,cv2.MORPH_CLOSE,np.ones((3,3),"u1"))
    peachy=(s>.07)&((h<45)|(h>340))&(v>.45); edge=cv2.erode(cat,np.ones((9,9),"u1"))==0; bad=(cat>0)&edge&peachy; ok=((cat>0)&~bad).astype("u1"); _,lab=cv2.distanceTransformWithLabels(1-ok,cv2.DIST_L2,5,labelType=cv2.DIST_LABEL_PIXEL); fl=np.flatnonzero(ok); ix=np.zeros(lab.max()+1,"i8"); ix[lab.ravel()[fl]]=fl; f=f.reshape(-1,3)[ix[lab]].reshape(f.shape)
    return cv2.resize(f,(W*S,H*S),interpolation=cv2.INTER_AREA),cv2.resize(cv2.erode(cat,np.ones((3,3),"u1")).astype("f4"),(W*S,H*S),interpolation=cv2.INTER_AREA)
def mask(p,shape,soft=0):
    m=np.zeros(shape[:2],"u1"); cv2.fillPoly(m,[np.round(np.array(p,"f8")*S*16).astype("i4")],255,cv2.LINE_AA,4); m=m.astype("f4")/255; return cv2.GaussianBlur(m,(0,0),soft*S) if soft else m
def ink(img,a,line,w=2.3,col=.02):
    m=np.zeros(a.shape,"u1"); cv2.polylines(m,[np.round(np.array(line)*S*16).astype("i4")],False,255,max(1,int(round(w*S))),cv2.LINE_AA,4); m=(m.astype("f4")/255); return img*(1-m[...,None])+col*m[...,None],np.maximum(a,m)
class View:
    """A window on the drawing (box in drawing px) shown k times as large."""
    def __init__(s,box,k,ss=2):
        s.x0,s.y0,s.x1,s.y1=box; s.k=k; s.ss=ss; K=k*ss; g=4.; s.gx,s.gy=np.meshgrid(np.arange(s.x0,s.x1+g,g),np.arange(s.y0,s.y1+g,g)); s.w,s.h=int((s.x1-s.x0)*k)*ss,int((s.y1-s.y0)*k)*ss
        u,v=np.meshgrid((np.arange(s.w)+.5)/K/g,(np.arange(s.h)+.5)/K/g); s.u,s.v=u.astype("f4"),v.astype("f4"); s.acc=np.zeros((s.h,s.w,4),"f4")
    def lay(s,rgb,a,f,p,tint=None,inv=None,solo=False):
        """Draws a layer over what is there. f(x,y,p): where a point of the drawing goes."""
        x,y=s.gx.copy(),s.gy.copy()
        if inv is not None: x,y=inv(x,y,p)
        for _ in range(5):                                            # Newton, so that big turns work as well
            q,r=f(x,y,p); q1,r1=f(x+.5,y,p); q2,r2=f(x,y+.5,p); a_,c_,b_,d_=(q1-q)*2,(r1-r)*2,(q2-q)*2,(r2-r)*2; D=a_*d_-b_*c_; D=np.where(np.abs(D)<.05,.05,D); ex,ey=s.gx-q,s.gy-r; x+=np.clip((d_*ex-b_*ey)/D,-60,60); y+=np.clip((a_*ey-c_*ex)/D,-60,60)
        mx,my=[(cv2.remap(c.astype("f4"),s.u,s.v,cv2.INTER_LINEAR)*S-.5).astype("f4") for c in(x,y)]; A=cv2.remap(a,mx,my,cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT,borderValue=0); C=cv2.remap(rgb,mx,my,cv2.INTER_CUBIC,borderMode=cv2.BORDER_REPLICATE).clip(0,1)
        if solo:                                                      # only the leg itself, no stray specks
            n,l,st,_=cv2.connectedComponentsWithStats((A>.06).astype("u1"),connectivity=8)
            if n>2: A=A*(l==1+st[1:,4].argmax())
        if tint is not None: C=C*np.array(tint,"f4")
        s.acc=np.dstack([C*A[...,None],A])+s.acc*(1-A[...,None]); return s
    def out(s): return cv2.resize(s.acc,(s.w//s.ss,s.h//s.ss),interpolation=cv2.INTER_AREA)
def gold(img,box):
    """The patch on his nose in the colour of the golden picture (some new drawings made it greenish)."""
    x0,y0,x1,y1=[int(v*S) for v in box]; r=img[y0:y1,x0:x1]; g=P.Z["golden"][178*S:206*S,216*S:246*S].reshape(-1,3); h=cv2.cvtColor(r,cv2.COLOR_BGR2HSV); m=((h[...,0]>28)&(h[...,0]<78)&(h[...,1]>.25)).astype("f4"); m=cv2.GaussianBlur(cv2.dilate(m,np.ones((3,3))),(0,0),1.2)[...,None]
    hg=cv2.cvtColor(g[None],cv2.COLOR_BGR2HSV)[0]; sel=(h[...,0]>28)&(h[...,0]<78)&(h[...,1]>.25)&(h[...,2]>.45); H0,S0,V0=[float(np.median(hg[:,i])) for i in range(3)]; H1,S1,V1=[float(np.median(h[...,i][sel])) for i in range(3)]
    n=h.copy(); n[...,0]=np.clip(h[...,0]+H0-H1,0,359); n[...,1]=np.clip(h[...,1]*S0/S1,0,1); n[...,2]=np.clip(h[...,2]*(1+.7*(V0/V1-1)),0,1); img=img.copy(); img[y0:y1,x0:x1]=r*(1-m)+cv2.cvtColor(n,cv2.COLOR_HSV2BGR)*m; return img
