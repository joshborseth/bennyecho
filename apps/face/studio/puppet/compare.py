"""compare.py: his expressions next to each other, and how far he is from the golden picture when he does nothing"""
import numpy as np, cv2, puppet as P
from where import ART
from concurrent.futures import ProcessPoolExecutor as E
L=[{},dict(shutL=.3,shutR=.3),dict(shutL=.55,shutR=.55),dict(shutL=1,shutR=1),dict(shutL=1,shutR=1,joy=1,smile=1),dict(mouth=.25),dict(mouth=.55),dict(mouth=.7,oh=1),dict(gx=-5,gy=-3),dict(gx=6,gy=2),dict(earL=1,earR=1),dict(tail=1,tailtip=1,squash=.05,lean=.5)]
bg=np.array([.66,.80,.98])
if __name__=="__main__":
    with E(12) as ex: R=list(ex.map(P.frame,L))
    I=[((r[...,:3]+bg*(1-r[...,3:]))*255).clip(0,255).astype("u1") for r in R]
    cv2.imwrite(P.D+"/q3.png",np.vstack([np.hstack([cv2.resize(i[170:420,180:480],None,fx=2,fy=2,interpolation=cv2.INTER_CUBIC) for i in I[j:j+3]]) for j in(0,3,6)]))
    cv2.imwrite(P.D+"/q4.png",np.hstack([I[9],I[10],I[11]]))
    # the same as the golden picture?
    R[0]=P.frame({},k=1.0); k=1.0; G=cv2.imread(ART+"/golden4.png"); g=cv2.resize(G,(int(512*k),int(640*k)),interpolation=cv2.INTER_AREA).astype("f4")/255; ox,oy=int(round(-P.X0*k)),int(round(-P.Y0*k)); r=R[0][oy:oy+g.shape[0],ox:ox+g.shape[1]]; m=cv2.erode((r[...,3]>.99).astype("u1"),np.ones((3,3)))>0
    d=np.abs(r[...,:3]-g).max(2); print("difference to the golden picture inside him: mean",round(float(d[m].mean()*255),2),"of 255, 99%",round(float(np.percentile(d[m],99)*255),1))
