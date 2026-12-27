"""everything.py OUT.mp4 | look OUT.png j j ..    everything he can do, drawn from the golden picture"""
import sys, numpy as np, cv2, stage as St, cast, walk
from act import Act
sm=lambda a,b,x: (lambda u:u*u*(3-2*u))(np.clip((np.asarray(x,"f8")-a)/(b-a),0,1))
END=61.0; a=Act(END); C=[]; cap=lambda t0,t1,s:C.append((t0,t1,s)); N=a.n; T=np.arange(N)/30
a.blink(.45,6.0,7.9,10.45,14.3,17.4,20.1,24.1,27.3,29.6,33.7,38.0,40.2,57.4)
# hello
cap(.7,5.6,"Says hello"); a.to(0,tail=.2).to(.75,squash=.05,nod=.35).to(1.0,squash=-.03,nod=-.25,roll=-3,smile=.8,browL=.5,browR=.5,tail=.9).to(1.2,squash=0); a.say(1.35,"e5 a7 o6"); a.to(2.3,joy=1,roll=3).to(2.8,tail=.2).to(3.6,joy=0).to(4.0,tail=.8).to(4.6,roll=0,smile=0,nod=0,browL=0,browR=0).to(4.9,squash=.03).to(5.1,squash=0,tail=.2)
arm=sm(.95,1.25,T)*(1-sm(4.45,4.75,T)); wav=np.sin(2*np.pi*2.1*(T-1.3))*sm(1.25,1.6,T)*(1-sm(4.1,4.45,T))
# looks around
cap(5.9,10.2,"Looks around"); a.to(6.1,gx=-5.5,gy=.5).to(6.22,yaw=-1.,nod=.05,lean=-.18,tail=.7).to(7.8,gx=6.5,gy=-1.5).to(7.92,yaw=1.05,nod=-.25,lean=.2,tail=0).to(9.5,gx=0,gy=0).to(9.6,yaw=0,nod=0,lean=0,tail=.4); a.flick(7.2,"L",.8); a.flick(8.7,"R",.8)
# tilts his head
cap(10.5,14.0,"Tilts his head"); a.to(10.6,roll=8.5,browL=.9,browR=.5,big=.5,gx=1.5,gy=-1,lean=.12).to(12.3,roll=-6.5,browL=.4,browR=.9,gx=-1.5,lean=-.12).to(13.8,roll=0,browL=0,browR=0,big=0,gx=0,gy=0,lean=0,tail=.1); a.flick(11.5,"R",1.); a.flick(13.2,"L",.9)
# talks
cap(14.3,20.0,"Talks"); a.to(14.4,nod=-.2,yaw=.35,browL=.4,browR=.4,smile=.5); a.say(14.5,"a7 e4 o6 . a5 a8 e3 o5 a6"); a.to(15.6,yaw=-.2,roll=-3,nod=.1,tail=.7); a.say(16.9,"o7 a4 a9 . e5 o4 a7 e4 a6 o3"); a.to(16.8,yaw=.2,roll=3,nod=-.1).to(18.1,yaw=-.35,roll=-2.5,browL=.7,browR=.7,tail=0).to(19.7,yaw=0,roll=0,browL=0,browR=0,nod=0,smile=0,tail=.5)
# happy
cap(20.3,24.0,"Is happy"); a.to(20.4,joy=1,smile=1.,nod=-.35,browL=.5,browR=.5,tail=1.).to(20.45,squash=.07).to(20.65,squash=-.045).to(20.85,squash=.03).to(21.0,squash=0).to(20.9,roll=5).to(21.5,roll=-5,tail=.1).to(22.1,roll=5,tail=1.).to(22.7,roll=-4,tail=.1).to(23.3,roll=0,tail=.8,joy=0,smile=.3,nod=0,browL=0,browR=0).to(24.,smile=0,tail=.2); a.syl.append((20.6,2.6,.62,False))
# surprised
cap(24.3,26.9,"Is surprised"); a.to(24.5,big=1.25,browL=1.3,browR=1.3,nod=-.45,squash=-.05,earL=-.35,earR=-.35,gy=-.5).to(24.85,squash=0).to(26.2,big=0,browL=0,browR=0,nod=0,earL=0,earR=0,gy=0); a.syl.append((24.5,1.8,.62,True))
# walks
cap(28.1,35.2,"Walks around"); a.to(27.5,gx=5,yaw=.8).to(28.2,gx=0,yaw=0,nod=0); a.flick(31.6,"L",.8); a.to(31.3,smile=.6,roll=4).to(32.3,smile=0,roll=0,gx=-5,yaw=-.8).to(32.9,gx=0,yaw=0)
go=sm(28.5,28.8,T)*(1-sm(30.3,30.65,T))+sm(33.0,33.3,T)*(1-sm(35.15,35.45,T)); CYC=.92; K0,K1=1.07,.76; phase=np.cumsum(go)/30/CYC; SPEED=2*walk.STRIDE/(walk.STANCE*CYC)*cast.POSES["walk"][4]*K1
dirn=np.where(T<32,1.,-1.); X=640+np.cumsum(go*dirn)/30*SPEED
# lies down
cap(35.6,42.6,"Lies down"); a.to(35.7,nod=.2).to(36.4,nod=0,tail=-.6).to(36.9,gx=-5,gy=0).to(37.0,yaw=-.9).to(38.1,gx=4,gy=-2).to(38.2,yaw=.7,nod=-.2,tail=.3).to(39.2,gx=0,gy=0,yaw=0,nod=0,tail=-.7).to(39.6,roll=5,smile=.8,browL=.4,browR=.4); a.say(39.8,"a5 o5 a7 e3"); a.to(41.,joy=1,roll=-3,tail=.3).to(42.0,joy=0,roll=0,smile=0,browL=0,browR=0,tail=-.5); a.flick(38.9,"R",.9)
# sleeps
cap(43.0,51.6,"Falls asleep"); a.lids(42.7,46.2,.45,.8); a.lids(43.8,53.6,1.,.7); a.to(42.9,nod=.6,earL=.2,earR=.2).to(43.9,nod=1.5,roll=3,tail=0).to(45.6,nod=0,roll=0,earL=0,earR=0); a.flick(48.0,"R",1.6); a.to(49.0,tail=1.6).to(49.6,tail=0); a.flick(50.3,"L",1.2)
night=sm(43.6,46.0,T)*(1-sm(51.0,52.4,T))
# stretches
cap(52.4,56.0,"Stretches"); a.to(52.6,tail=.9).to(53.6,tail=-.8).to(54.6,tail=.9).to(55.4,tail=0); a.flick(54.4,"R",.8); st=.15+1.05*sm(52.6,53.7,T)-.25*sm(54.7,55.5,T)
# the end
a.to(56.2,smile=.7,tail=.6).to(57.8,roll=4,joy=0).to(58.2,joy=1,smile=1,browL=.4,browR=.4,nod=-.2,tail=1.).to(59.9,joy=0,smile=.5,roll=0,nod=0,tail=.3); a.syl.append((58.3,1.5,.5,False))
#     when   from       to          how long before / how fast he settles
SW=[(28.1,"sit","walk",.22,8.),(31.05,"walk","sit",.20,8.),(32.75,"sit","walkL",.20,8.),(35.6,"walkL","lie",.24,7.),(45.3,"lie","curl",.42,4.5),(52.4,"curl","stretch",.24,7.),(56.0,"stretch","sit",.24,7.)]
for sw in SW: a.lid.append((sw[0]-.105,1.))                         # he blinks while he turns
PO=a.poses(); KS=[(0,K0),(27.0,K1),(56.3,K0)]
def cam(t):
    k=KS[0][1]
    for (t0,_),(t1,v) in zip(KS,KS[1:]): k=k+(v-k)*float(sm(t1,t1+1.1,t))
    return k
XC=[(0,640.),(35.6,None),(45.0,600.),(52.4,640.),(56.2,640.)]
def place(t,name):
    i=min(N-1,int(t*30)); x=X[i]
    if t>=35.6: x=X[-1]+(640-X[-1])*float(sm(44.2,47.,t))*1.
    return x
def who(t):
    """Who is on stage: pose, the point his face heads for, how far"""
    cur="sit"
    for (s,A,B,pre,f) in SW:
        ha,hb=[cast.head(n.rstrip("L"),n=="walkL") for n in(A,B)]; m=((ha[0]+hb[0])/2,(ha[1]+hb[1])/2*.95)
        if s-pre<=t<s: u=(t-s+pre)/pre; return A,m,u*u*(1.6-.6*u)
        if t>=s: cur=B
        if s<=t<s+1.1: u=t-s; return B,m,float(np.exp(-f*u)*np.cos(2*np.pi*f*.17*u))*(1-float(sm(.8,1.1,u)))
    return cur,None,0.
def pic(j):
    t=j/30; K=cam(t); base=742-(1.07-K)/(1.07-.76)*62; n=float(night[j]); fr=cast.room(n); nm,m,w=who(t); x=place(t,nm); fl=nm=="walkL"; nm=nm.rstrip("L"); dx=0. if m is None else (m[0]-cast.head(nm,fl)[0])*w*.4*K
    p=dict(PO[j]); p.update(arm=float(arm[j]),armwave=float(wav[j]),phase=float(phase[j]),go=float(go[j]),stretch=float(st[j])); fr=cast.shade(fr,nm,x,base,K,flip=fl,n=n,sq=p["squash"],dx=dx); fr=cast.put(fr,nm,p,x,base,K,flip=fl,n=n,to=m,w=w)
    for t0,t1,s in C:
        if t0-.01<=t<=t1: fr=St.caption(fr,s,min(1,(t-t0)/.2,(t1-t)/.2))
    return (fr*255+.5).clip(0,255).astype("u1")
import hashlib
from where import HERE
def _v(*f): return hashlib.md5(b"".join(open(HERE+"/"+n,"rb").read() for n in f)).hexdigest()
_V=dict(sit=_v("puppet.py","wave.py","core.py","cast.py","parts.py"),**{n:_v("puppet.py",n+".py","core.py","cast.py","parts.py") for n in("walk","lie","curl","stretch")})
def key(j):
    t=j/30; nm,m,w=who(t); p={k:round(v,4) for k,v in PO[j].items()}; cap_=[(s,round(min(1,(t-a_)/.2,(b_-t)/.2),3)) for a_,b_,s in C if a_-.01<=t<=b_]; return repr((nm,m,round(w,4),p,round(place(t,nm),2),round(cam(t),4),[round(float(q[j]),4) for q in(arm,wav,phase,go,st,night)],cap_,_V[nm.rstrip("L")]))
if __name__=="__main__":
    if sys.argv[1]=="look":
        from multiprocessing import Pool
        js=[int(float(v)*30) for v in sys.argv[3:]]
        with Pool(12) as p: I=p.map(pic,js,1)
        I=[cv2.resize(i,(640,400),interpolation=cv2.INTER_AREA) for i in I]; I+=[I[0]*0]*(-len(I)%4); cv2.imwrite(sys.argv[2],np.vstack([np.hstack(I[k:k+4]) for k in range(0,len(I),4)]))
    else: St.film(sys.argv[1],pic,N,key=key)
