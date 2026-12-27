"""cast.py: all his poses in one room. put(frame, pose name, numbers, x, base, K): x and base on the screen, K = size (1.07 = the golden picture filling the Echo)."""
import numpy as np, cv2, puppet as P, stage as St, wave, lie, curl, stretch
try: import walk
except Exception as e: walk=None
WD,HT=St.WD,St.HT
#            frame        box                         floor  middle  size  shadow (middle x,y, half width, half height, turn)
POSES=dict(sit=(wave.frame,(P.X0,P.Y0,P.X1,P.Y1),606.,252.,1.0,(252,570,254,43,0)),
 lie=(lie.frame,lie.BOX,455.,221.,1.2118,(322,416,300,46,-3)),
 curl=(curl.frame,curl.BOX,455.,300.,1.16,(326,412,292,56,0)),
 stretch=(stretch.frame,stretch.BOX,478.,330.,1.50,(335,428,292,46,9)))
if walk: POSES["walk"]=(walk.frame,walk.BOX,walk.FLOOR,walk.MID,1.42,(322,456,235,21,0))
NIGHT=np.array([[.62,.38,.30],[.34,.20,.15]],"f4")                   # top and bottom of the room at night (blue, green, red)
_day=None
def room(n=0.):
    global _day,_night
    if _day is None: _day=St.room(); g=np.linspace(0,1,HT)[:,None,None]; a=np.array([.30,.15,.17],"f4"); b=np.array([.46,.25,.27],"f4"); _night=np.broadcast_to(a+(b-a)*g,(HT,WD,3)).astype("f4")
    return _day.copy() if n<=0 else _day*(1-n)+_night*n
def shade(fr,name,x,base,K,al=1.,up=0.,flip=False,n=0.,sq=0.,dx=0.):
    f,box,floor,mid,k0,(cx,cy,rx,ry,tu)=POSES[name]; k=K*k0; s=1-.28*min(1,up/90); c=(x+dx+(cx-mid)*k*(-1 if flip else 1),base+(cy-floor)*k); m=np.zeros((HT,WD),"u1"); cv2.ellipse(m,(int(c[0]*16),int(c[1]*16)),(int(rx*k*s*(1+.45*sq)*16),int(ry*k*s*16)),-tu if flip else tu,0,360,255,-1,cv2.LINE_AA,4)
    m=cv2.GaussianBlur(m.astype("f4")/255,(0,0),1.6)[...,None]*al; col=St.SHADOW*(1-n)+np.array([.22,.10,.115],"f4")*n; return fr*(1-m)+col*m
HEAD=dict(sit=(232,195),walk=(515,145),lie=(205,205),curl=(270,290),stretch=(505,290))      # middle of his face in each drawing
def head(name,flip=False): _,_,fl,mid,k0,_=POSES[name]; x,y=HEAD[name]; return (x-mid)*k0*(-1 if flip else 1),(fl-y)*k0
def put(fr,name,p,x,base,K,flip=False,n=0.,to=None,w=0.):
    """to, w: his face goes w (0..1) of the way to this point (from the middle of his feet), his feet stay on the floor."""
    f,box,floor,mid,k0,_=POSES[name]; k=K*k0; R=f(p,k); h,wd=R.shape[:2]
    if flip: R=R[:,::-1].copy()
    ax=(box[2]-mid)*k if flip else (mid-box[0])*k; ay=(floor-box[1])*k; M=np.float32([[1,0,x-ax],[0,1,base-ay]])
    if to is not None and abs(w)>1e-3:
        hx,hy=head(name,flip); dx=(to[0]-hx)*w; sy=1+(to[1]/hy-1)*w; sx=1+(1/sy-1)*.45; sh=.6*dx/(hy*sy); A=np.float32([[sx,0,x+.4*dx*K-sx*ax],[0,sy,base-sy*ay]]); M=np.float32([[A[0,0],-sh*sy,A[0,2]+sh*(base-A[1,2])],[0,sy,A[1,2]]])     # lean + squeeze, feet fixed
    x0,y0=int(np.floor(M[0,2]))-260,int(np.floor(M[1,2]))-60; M[0,2]-=x0; M[1,2]-=y0; R=cv2.warpAffine(R,M,(wd+620,h+220),flags=cv2.INTER_LINEAR if w==0 else cv2.INTER_CUBIC); R=np.clip(R,0,1); R[...,:3]=np.minimum(R[...,:3],R[...,3:])
    if n>0: R=R*np.array([1-.10*n,1-.30*n,1-.27*n,1],"f4")
    return St.put(fr,R,x0,y0)
