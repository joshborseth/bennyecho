"""Finds jumps in a film of him: single pictures that change far more than the ones around them. Usage: python3 pops.py FILM (needs numpy and ffmpeg)"""
import subprocess,sys,numpy as np,os
f=os.path.expanduser(sys.argv[1]); w,h=320,200
r=subprocess.run(["ffmpeg","-v","error","-i",f,"-vf",f"scale={w}:{h}","-pix_fmt","gray","-f","rawvideo","-"],capture_output=True).stdout
a=np.frombuffer(r,"u1").reshape(-1,h,w)[:,50:,145:].astype("i2"); d=np.abs(np.diff(a,axis=0)).mean((1,2))
# A jump is one picture that changes far more than the ones around it.
m=np.array([np.median(np.r_[d[max(0,i-5):i],d[i+1:i+6]]) for i in range(len(d))]); s=d-m; o=np.argsort(-s)[:8]; print("typical change",round(float(np.median(d)),2),"largest",round(float(d.max()),2)); print([(round((i+1)/60,2),round(float(d[i]),2),round(float(m[i]),2)) for i in o]); print("standing still for 0.5 s or more:",int((np.convolve(d<0.004,np.ones(30),"valid")==30).sum()))
