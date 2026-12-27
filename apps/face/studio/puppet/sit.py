"""sit.py OUT.mp4 | look OUT.png j j j    him sitting: everything the golden picture itself can do"""
import sys, numpy as np, cv2, stage as St
from act import Act
a=Act(33); C=[]
def cap(t0,t1,s): C.append((t0,t1,s))
a.blink(1.6,4.9,8.4,11.2,16.0,19.2,24.9)
# 0-3.5 just him
a.to(.0,tail=.15); a.flick(2.5,"L",.8)
# looks around
cap(3.2,8.4,"Looks around"); a.to(3.3,gx=-5.5,gy=.5).to(3.45,yaw=-1.,nod=.05,lean=-.18).to(5.0,gx=6.5,gy=-1.5).to(5.15,yaw=1.05,nod=-.25,lean=.2).to(6.9,gx=0,gy=0).to(7.0,yaw=0,nod=0,lean=0).to(3.6,tail=.7).to(5.4,tail=.0).to(7.2,tail=.5); a.flick(5.6,"R",.7)
# tilts his head
cap(8.6,12.4,"Tilts his head"); a.to(8.7,roll=8.5,browL=.9,browR=.5,big=.5,gx=1.5,gy=-1,lean=.12).to(10.5,roll=-6.5,browL=.4,browR=.9,gx=-1.5,lean=-.12).to(12.2,roll=0,browL=0,browR=0,big=0,gx=0,gy=0,lean=0,tail=.1); a.flick(9.6,"R",1.); a.flick(11.5,"L",.9)
# talks
cap(12.7,18.9,"Talks"); a.say(12.9,"a7 e4 o6 . a5 a8 e3 o5 a6"); e=a.end; a.to(12.8,nod=-.2,yaw=.35,browL=.4,browR=.4,smile=.5).to(14.0,yaw=-.2,roll=-3,nod=.1); a.say(15.3,"o7 a4 a9 . e5 o4 a7 e4 a6 o3"); a.to(15.2,yaw=.2,roll=3,nod=-.1,gy=0).to(16.6,yaw=-.35,roll=-2.5,browL=.7,browR=.7).to(18.3,yaw=0,roll=0,browL=0,browR=0,nod=0,smile=0); a.to(13.5,tail=.7).to(15.5,tail=-.1).to(17.5,tail=.6)
# happy
cap(19.1,23.6,"Is happy"); a.to(19.5,joy=1,smile=1.,nod=-.35,browL=.5,browR=.5,tail=1.).to(19.55,squash=.07).to(19.75,squash=-.045).to(19.95,squash=.03).to(20.1,squash=0).to(20.0,roll=5).to(20.6,roll=-5,tail=.1).to(21.2,roll=5,tail=1.).to(21.8,roll=-4,tail=.1).to(22.4,roll=0,tail=.8); a.say(20.2,"a5"); a.syl[-1]=(19.7,2.9,.62,False); a.to(22.9,joy=0,smile=.3,nod=0,browL=0,browR=0).to(23.6,smile=0,tail=.2)
# surprised
cap(23.9,26.9,"Is surprised"); a.to(24.2,big=1.25,browL=1.3,browR=1.3,nod=-.45,squash=-.055,earL=-.35,earR=-.35,gy=-.5).to(24.55,squash=0); a.syl.append((24.2,2.0,.62,True)); a.to(26.2,big=0,browL=0,browR=0,nod=0,earL=0,earR=0,gy=0)
# dozes off
cap(27.1,32.2,"Gets sleepy"); a.lids(27.3,31.0,.42,.9); a.lids(28.9,30.75,1.,.55); a.to(27.4,nod=.35,roll=2.5,earL=.25,earR=.25,tail=0).to(29.0,nod=1.15,roll=5,lean=.1).to(30.55,nod=-.25,roll=0,earL=0,earR=0,browL=.6,browR=.6,lean=0).to(31.6,nod=0,browL=0,browR=0); a.blink(31.35)
PO=a.poses(); N=a.n
def pic(j):
    t=j/30; fr=St.sitting(PO[j])
    for t0,t1,s in C:
        if t0-.01<=t<=t1: fr=St.caption(fr,s,min(1,(t-t0)/.2,(t1-t)/.2))
    return (fr*255+.5).clip(0,255).astype("u1")
if __name__=="__main__":
    if sys.argv[1]=="look":
        from multiprocessing import Pool
        js=[int(v) for v in sys.argv[3:]]
        with Pool(12) as p: I=p.map(pic,js)
        I=[cv2.resize(i,(640,400),interpolation=cv2.INTER_AREA) for i in I]; cv2.imwrite(sys.argv[2],np.vstack([np.hstack(I[k:k+3]) for k in range(0,len(I)//3*3,3)]))
    else: St.film(sys.argv[1],pic,N)
