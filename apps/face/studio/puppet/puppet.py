"""puppet.py: the golden picture of Benny, moving.  frame(pose, k) -> premultiplied BGR + alpha on a canvas in golden px (X0..X1, Y0..Y1) times k.
Every line and colour comes from the picture (and its expression drawings made from it); this file only bends and uncovers them."""
import cv2, numpy as np
from where import WORK
cv2.setNumThreads(1); D=WORK; S=2; W,H=1024,1280
Z={k:v for k,v in np.load(D+"/parts.npz").items()}
X0,X1,Y0,Y1=-35,549,-45,627; FLOOR=606.
REST=dict(shutL=0.,shutR=0.,joy=0.,gx=0.,gy=0.,mouth=0.,oh=0.,smile=0.,browL=0.,browR=0.,big=0.,yaw=0.,nod=0.,roll=0.,earL=0.,earR=0.,breath=0.,ruff=0.,ruffy=0.,lean=0.,squash=0.,tail=0.,tailtip=0.,t=0.,nose=0.)
sm=lambda a,b,x:(lambda u:u*u*(3-2*u))(np.clip((x-a)/(b-a),0,1)); mix=lambda a,b,t:a+(b-a)*t
def fill(shape,off,*c):
    m=np.zeros(shape,"u1"); q=(np.concatenate(c)-off)*S; cv2.fillPoly(m,[np.round(q*16).astype("i4")],255,cv2.LINE_AA,4); return m.astype("f4")/255
ROI=dict(L=(130,138,216,216),R=(238,122,330,200)); MR=(160,215,312,350)
_x,_y=np.meshgrid(np.arange(W,dtype="f4")/S,np.arange(H,dtype="f4")/S)
def eye(F,e,c,joy,gx,gy):
    x0,y0,x1,y1=ROI[e]; sl=np.s_[y0*S:y1*S,x0*S:x1*S]; off=np.array([x0,y0]); g=lambda n:Z[f"{e}_{n}"]; sh=((y1-y0)*S,(x1-x0)*S); I=F[sl]
    if c<=0 and gx==0 and gy==0: return
    iris,disc=[cv2.warpAffine(a[sl],np.float32([[1,0,gx*S],[0,1,gy*S]]),(sh[1],sh[0]),flags=cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE) for a in(g("iris"),g("disc"))]
    ball=g("white")[sl]; ball=ball*(1-disc[...,None])+iris*disc[...,None]
    if c<=0: o=g("open")[sl][...,None]; F[sl]=I*(1-o)+ball*o; return
    top,bot=g("sh_top")*(1-joy)+g("ha_top")*joy,g("sh_bot")*(1-joy)+g("ha_bot")*joy; tgt=Z["skin_shut"][sl]*(1-joy)+Z["skin_happy"][sl]*joy
    lift=joy*.75; cu=c*(1-.25*joy) if c<1 else 1.; cu=mix(c,c*c*(3-2*c),.5); cl=float(sm(.5,1.,c))*(1-joy)+float(sm(.1,1.,c))*joy
    uo,ui=mix(g("up_out"),top,cu),mix(g("up_in"),bot,cu); mid=(top+bot)/2; li,lo=mix(g("lo_in"),mid,cl),mix(g("lo_out"),bot,cl)
    a=np.sin(np.linspace(0,np.pi,len(ui)))*4*c*(1-c)*6.5*(1-joy); ui=ui-np.c_[0*a,a]; uo=uo-np.c_[0*a,a]
    z=g("zone")[sl]; gone=g("gone")[sl]; k=np.maximum(float(sm(0,.75,c))*z,gone*float(sm(0,.10,c)))[...,None]; skin=I*(1-k)+tgt*k
    if c<.999:
        o=fill(sh,off,ui,li[::-1])[...,None]; yy=_y[sl]-np.interp(_x[sl][0],ui[:,0],ui[:,1])[None]; ball=ball*(1-.45*float(sm(0,.3,c))*np.clip(1-yy/7,0,1)[...,None]); skin=skin*(1-o)+ball*o
        l=fill(sh,off,li,lo[::-1])[...,None]; skin=skin*(1-l)+np.array([.02,.01,.01])*l
    u=fill(sh,off,uo,ui[::-1])[...,None]; skin=skin*(1-u)+np.array([.02,.01,.01])*u; w=float(sm(0,.10,c)); F[sl]=I*(1-w)+skin*w
HULL=Z["UG"]+np.interp(np.arange(W)/S,[205,216,226,234.5,244,254,262],[0,.8,4.6,9.2,4.6,.8,0])       # the lower lip has no peak in the middle
def mouth(F,o,oh):
    """Opens the mouth along his own lip line: his chin and fur move down, the inside comes from the drawing with the open mouth."""
    if o<=.004: return
    x0,y0,x1,y1=MR; sl=np.s_[y0*S:y1*S,x0*S:x1*S]; X,Y=_x[sl],_y[sl]; xs=X[0]; cs=slice(x0*S,x1*S); ug,hu=Z["UG"][cs],HULL[cs]; go=float(sm(0,.22,o))
    if oh>.5: src,u,l=Z["oh"],Z["UR"][cs],Z["LR"][cs]; wx=1-sm(9,20,np.abs(xs-236.3)); k=min(1.35,o*1.25); lo=ug+(np.maximum(l,u)-ug)*wx*k; um=ug+(u-ug)*wx*min(1.,k); lo=np.maximum(lo,um); span=(xs>223.2)&(xs<249.8)
    else: src,u,l=Z["open"],Z["UO"][cs],Z["LO"][cs]; wx=1-sm(56,66,np.abs(xs-236)); um=ug+(u-ug)*wx*float(sm(0,.6,o)); lo=ug+(hu-ug)*go*(1-o)+(l-ug)*wx*o; lo=np.maximum(lo,um); span=(xs>182)&(xs<289)
    top=np.where(np.abs(xs-234)<13,236.2,mix(236.2,222,sm(13,30,np.abs(xs-234)))); top=np.minimum(top,np.minimum(um,ug)-2); end=346.; e=(sm(0,8,X-x0)*sm(0,8,x1-X)*sm(0,14,y1-Y))[...,None]
    d=(lo-ug)*np.clip((lo-um)/2,0,1); f=np.clip((end-Y)/(end-lo),0,1)
    if oh>.5: yb=Y-7*k*np.exp(-((X-236)/34)**2)*sm(6,26,Y-ug)*np.clip((end-Y)/50,0,1); yb=np.where(Y<top,Y,np.where(Y<um,top+(Y-top)*(ug-top)/(um-top),np.where(Y<ug+6,Y,yb)))
    else:
        ds=cv2.GaussianBlur(np.float32((lo-ug)[None]),(0,0),18*S)[0]; skip=2.4*np.clip((lo-um-.5)/2,0,1); yb=Y-mix(np.broadcast_to(lo-ug,Y.shape),ds,sm(0,16,Y-lo))*f+skip*np.clip(1-(Y-lo)/14,0,1); yb=np.where(Y<top,Y,np.where(Y<um,top+(Y-top)*(ug-top)/(um-top),np.where(Y<lo,ug,yb)))
    b=cv2.remap(F,(X*S).astype("f4"),(yb*S).astype("f4"),cv2.INTER_LINEAR); F[sl]=F[sl]*(1-e)+b*e
    gap=np.maximum(lo-um,1e-3); ya=u+(Y-um)*(np.maximum(l-u,.01)/gap); a=cv2.remap(src,(X*S).astype("f4"),(ya*S).astype("f4"),cv2.INTER_LINEAR); m=np.clip((Y-um+1.2)*S,0,1)*np.clip((lo+1.0-Y)*S,0,1)*np.clip(gap/1.2,0,1)*span; m=cv2.GaussianBlur(m.astype("f4"),(0,0),.6)[...,None]
    a=a*np.clip(gap/5-.15,0,1)[None,:,None]; F[sl]=F[sl]*(1-m)+a*m
EL,ER=(np.array([103.,130.]),np.array([-.612,-.791]),np.array([141.,103.])),(np.array([253.,78.]),np.array([.52,-.857]),np.array([300.,104.]))
def rot(x,y,c,a,w):
    a=a*w; s,k=np.sin(a),np.cos(a); u,v=x-c[0],y-c[1]; return c[0]+u*k-v*s,c[1]+u*s+v*k
def head(x,y,p,neck=None):
    """Where a point goes when his face, ears and head move. neck: how much each point follows the head."""
    r=np.pi/180
    for (cx,cy,rx,ry),b in(((179,150,34,17),p["browL"]),((275,134,36,17),p["browR"])):
        if b: y=y-6*b*np.clip(1-((x-cx)/rx)**2-((y-cy)/ry)**2,0,1)**1.5
    if p["big"]:
        for cx,cy in((180,180),(276,164)): d=np.hypot((x-cx)/44,(y-cy)/38); w=p["big"]*.16*np.clip(1-d*d,0,1)**2; x,y=x+(x-cx)*w,y+(y-cy)*w
    if p["smile"]:
        for cx,cy,s in((186,259,-1),(286,247,1)): w=p["smile"]*np.exp(-((x-cx)**2+(y-cy)**2)/(2*15.**2)); x,y=x+2.*s*w,y-5*w
    if p["nose"]: y=y-2.2*p["nose"]*np.exp(-((x-232)**2+(y-222)**2)/(2*17.**2))
    ex=x; ey=y; wl=sm(0,42,(ex-EL[0][0])*EL[1][0]+(ey-EL[0][1])*EL[1][1]); wr=sm(0,48,(ex-ER[0][0])*ER[1][0]+(ey-ER[0][1])*ER[1][1])
    x,y=rot(x,y,EL[2],-p["earL"]*r*16,wl); x,y=rot(x,y,ER[2],p["earR"]*r*16,wr)
    q=((ex-232)/152)**2+((ey-196)/138)**2; z=np.clip(1-q,0,1)**1.6+.30*np.exp(-((ex-232)**2+(ey-224)**2)/(2*30.**2))-.35*(wl+wr); wh=sm(455,235,ey) if neck is None else neck
    x=x+p["yaw"]*(13*z+4.5*wh); y=y+p["nod"]*(10*z+5*wh)
    x,y=rot(x,y,(248,345),p["roll"]*r,wh)
    wr_=sm(250,400,ey)*sm(600,470,ey); fr=np.clip(np.abs(ex-245)/190,0,1)**2*sm(600,500,ey)*sm(180,280,ey)
    x=x+p["ruff"]*(4.5*wr_+3*fr)+.55*np.sin(p["t"]*1.7-ey/34)*fr; y=y+p["ruffy"]*4*wr_
    return x,y
def fwd(x,y,p):
    """Where a point of the sitting picture goes."""
    ey=y; x,y=head(x,y,p)
    b=p["breath"]; up=np.clip((FLOOR-y)/560,-.1,1.2); x=x+(x-250)*.014*b*np.exp(-((ey-440)/95)**2); y=y-5.0*b*sm(0,.45,up)*(.6+.4*up)
    s=p["squash"]; x=x+(x-250)*.55*s*(1-.35*up); y=FLOOR-(FLOOR-y)*(1-s) if s else y
    return x+p["lean"]*30*np.clip(up,0,2)**1.4,y
def ftail(x,y,p):
    h=np.clip((548-y)/190,0,1.2); a=(p["tail"]*9*h**.8+p["tailtip"]*5*h**2+.5*np.sin(p["t"]*1.3-h*2.)*h)*np.pi/180; x2,y2=rot(x,y,(434,550),a,1.); tip=np.clip((x-452)/40,0,1); x2=x2+tip*(1.3*np.sin(p["t"]*2.1-y/30)*.5+p["tailtip"]*1.5)
    b=p["breath"]; up=np.clip((FLOOR-y2)/560,-.1,1.2); s=p["squash"]; x2=x2+(x2-250)*.55*s*(1-.35*up); y2=FLOOR-(FLOOR-y2)*(1-s); return x2+p["lean"]*30*np.clip(up,0,2)**1.4+.6*b,y2-1.5*b*up
_g=4.; GX,GY=np.meshgrid(np.arange(X0,X1+_g,_g),np.arange(Y0,Y1+_g,_g))
def inverse(f,p):
    x,y=GX.copy(),GY.copy()
    for _ in range(9): a,b=f(x,y,p); x+=GX-a; y+=GY-b
    return x,y
def lay(rgb,a,m,k):
    w,h=int((X1-X0)*k),int((Y1-Y0)*k); u,v=np.meshgrid((np.arange(w)+.5)/k/_g-.0,(np.arange(h)+.5)/k/_g); u,v=u.astype("f4"),v.astype("f4")
    mx,my=[(cv2.remap(c.astype("f4"),u,v,cv2.INTER_LINEAR)*S-.5).astype("f4") for c in m]
    A=cv2.remap(a,mx,my,cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT,borderValue=0); C=cv2.remap(rgb,mx,my,cv2.INTER_CUBIC,borderMode=cv2.BORDER_REPLICATE); return np.clip(C,0,1)*A[...,None],A
def face(p):
    F=Z["body"].copy(); mouth(F,p["mouth"],p["oh"])
    for e,c in(("L",p["shutL"]),("R",p["shutR"])): eye(F,e,min(1.,max(0.,c)),min(1.,max(0.,p["joy"])),p["gx"],p["gy"])
    return F
def frame(pose,k=1.07,ss=2):
    p={**REST,**pose}; K=k*ss; B,ba=lay(face(p),Z["body_a"],inverse(fwd,p),K); T,ta=lay(Z["tail"],Z["tail_a"],inverse(ftail,p),K); C=B+T*(1-ba[...,None]); A=ba+ta*(1-ba); R=np.dstack([C,A]); h,w=R.shape[:2]
    return cv2.resize(R[:h//ss*ss,:w//ss*ss],(w//ss,h//ss),interpolation=cv2.INTER_AREA) if ss>1 else R
if __name__=="__main__":
    import time; from concurrent.futures import ProcessPoolExecutor as E
    P=[{},dict(gx=5,gy=1),dict(gx=-5,gy=-3),dict(shutL=.35,shutR=.35),dict(shutL=.7,shutR=.7),dict(shutL=1,shutR=1),
       dict(shutL=1,shutR=1,joy=1,smile=.6),dict(shutL=.5,shutR=.5,joy=1),dict(mouth=.25),dict(mouth=.6),dict(mouth=1),dict(mouth=.8,oh=1),
       dict(yaw=1,gx=4),dict(yaw=-1,gx=-4),dict(nod=1,gy=3),dict(nod=-1,gy=-3),dict(roll=8),dict(roll=-8,big=1,browL=1,browR=1,mouth=.5,oh=1)]
    t=time.time(); frame(P[-1]); print("one picture",round(time.time()-t,2),"s")
    with E(9) as ex: R=list(ex.map(frame,P))
    bg=np.array([.66,.80,.98]); sh=lambda R:((R[...,:3]+bg*(1-R[...,3:]))*255).clip(0,255).astype("u1"); I=[sh(r) for r in R]
    cv2.imwrite(D+"/q1.png",np.vstack([np.hstack([cv2.resize(i[60:460,60:500],None,fx=.85,fy=.85,interpolation=cv2.INTER_AREA) for i in I[j:j+6]]) for j in range(0,18,6)])); cv2.imwrite(D+"/q2.png",np.hstack([I[0],I[16],I[12]]))
