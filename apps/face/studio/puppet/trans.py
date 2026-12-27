"""trans.py OUT.png T T ..: the pictures around these moments of everything.py, one row each"""
import sys,numpy as np,cv2,everything as E
from multiprocessing import Pool
L=[]
for t in map(float,sys.argv[2:]): L+=[int(t*30)+d for d in(-5,-3,-2,-1,0,1,2,4,8)]
if __name__=="__main__":
    with Pool(8) as p: I=p.map(E.pic,L,1)
    I=[cv2.resize(i[60:,:],(320,200),interpolation=cv2.INTER_AREA) for i in I]; cv2.imwrite(sys.argv[1],np.vstack([np.hstack(I[k:k+9]) for k in range(0,len(I),9)]))
