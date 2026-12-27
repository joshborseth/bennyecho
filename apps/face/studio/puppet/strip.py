"""strip.py VIDEO OUT.png START N STEP x0 y0 x1 y1 COLS: pictures of a film next to each other"""
import av, sys, numpy as np, cv2
v,o=sys.argv[1:3]; s,n,st,x0,y0,x1,y1,c=map(int,sys.argv[3:11]); want=set(range(s,s+n*st,st)); I=[]
with av.open(v) as f:
    for i,fr in enumerate(f.decode(video=0)):
        if i in want: I.append(fr.to_ndarray(format="bgr24")[y0:y1,x0:x1].copy()); cv2.putText(I[-1],str(i),(4,16),0,.5,(0,0,255),1)
        if i>max(want): break
while len(I)%c: I.append(I[-1]*0)
cv2.imwrite(o,np.vstack([np.hstack(I[k:k+c]) for k in range(0,len(I),c)]))
