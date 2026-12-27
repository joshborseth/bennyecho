"""stage.py: the peach room of the golden picture on the Echo's screen, his shadow, a caption, and films."""
import numpy as np, cv2, os, sys, puppet as P
from where import ART,HERE
from PIL import Image,ImageDraw,ImageFont
WD,HT,K=1280,800,1.07; FEET=742                                   # screen, size, floor line
FONT=HERE+"/../../public/fonts/inter-latin.woff2"
def room():
    """The wall of the golden picture, carried on to the edges of the screen."""
    G=cv2.imread(ART+"/golden4.png"); g=cv2.resize(G,(256,320),interpolation=cv2.INTER_AREA).astype("f4")/255; a=cv2.resize(np.maximum(P.Z["body_a"],P.Z["tail_a"]),(256,320)); a=cv2.dilate(a,np.ones((9,9))); y,x=np.mgrid[0:320,0:256]; ok=(a<.01)&(y<255)
    X=lambda x,y:np.stack([np.ones_like(x),y,y*y,x,x*x],-1); u,v=(x-128)/320.,y/320.; c=np.linalg.lstsq(X(u[ok],v[ok]),g[ok],rcond=None)[0]; sy,sx=np.mgrid[0:HT,0:WD]; v=np.clip(((sy-FEET)/K+P.FLOOR)/640,.12,.84); u=np.clip((sx-WD/2)/K/640,-.42,.42); u=.42*np.tanh((sx-WD/2)/K/640/.42)
    return np.clip(X(u,v)@c,0,1).astype("f4")
SHADOW=np.array([.525,.655,.862],"f4")                             # colour of his shadow in the picture (blue, green, red)
_bg=None
def caption(fr,text,al):
    if not text or al<=0: return fr
    f=ImageFont.truetype(FONT,30); f.set_variation_by_name("SemiBold"); im=Image.fromarray((fr[...,::-1]*255).clip(0,255).astype("u1")); l=Image.new("RGBA",im.size); d=ImageDraw.Draw(l); w=d.textlength(text,font=f); y=44; d.rounded_rectangle((WD/2-w/2-24,y-25,WD/2+w/2+24,y+25),25,fill=(52,40,46,int(205*al))); d.text((WD/2,y),text,font=f,fill=(255,250,244,int(255*al)),anchor="mm")
    im.paste(l,(0,0),l); return np.asarray(im)[...,::-1].astype("f4")/255
def shadow(fr,cx,cy,rx,ry,al=1.,soft=1.6):
    m=np.zeros((HT,WD),"u1"); cv2.ellipse(m,(int(cx*16),int(cy*16)),(int(rx*16),int(ry*16)),0,0,360,255,-1,cv2.LINE_AA,4); m=cv2.GaussianBlur(m.astype("f4")/255,(0,0),soft)[...,None]*al; return fr*(1-m)+SHADOW*m
def put(fr,R,x,y):
    x,y=int(round(x)),int(round(y)); h,w=R.shape[:2]; a,b,c,d=max(0,y),min(HT,y+h),max(0,x),min(WD,x+w)
    if a<b and c<d: r=R[a-y:b-y,c-x:d-x]; fr[a:b,c:d]=fr[a:b,c:d]*(1-r[...,3:])+r[...,:3]
    return fr
def sitting(p,x=.5,up=0.):
    global _bg
    if _bg is None: _bg=room()
    fr=_bg.copy(); cx=WD*x; ox=cx-(252-P.X0)*K; oy=FEET-(P.FLOOR-P.Y0)*K; s=1-.25*min(1,up/90); fr=shadow(fr,cx,oy+(570-P.Y0)*K,254*K*s,43*K*s); return put(fr,P.frame(p,K),ox,oy-up)
def yuv(im):
    """Picture (blue, green, red, 8 bit) -> film planes, exact BT.709, so that his white stays white."""
    f=im.astype("f4"); B,G,R=f[...,0],f[...,1],f[...,2]; Y=.2126*R+.7152*G+.0722*B; Cb=(B-Y)/1.8556; Cr=(R-Y)/1.5748; h,w=Y.shape; half=lambda c:cv2.resize(c,(w//2,h//2),interpolation=cv2.INTER_AREA)
    q=lambda c,o,k:np.clip(np.rint(o+c*k/255),0,255).astype("u1"); return np.concatenate([q(Y,16,219).ravel(),q(half(Cb),128,224).ravel(),q(half(Cr),128,224).ravel()]).reshape(h*3//2,w)
_fun=_key=None
def _start(f,k):
    global _fun,_key; _fun,_key=f,k
def _one(j):
    """Pictures already made are kept in film.cache, so that a small change only makes the changed part again."""
    import zlib,hashlib
    if _key is None: return yuv(_fun(j))
    f=f"{P.D}/film.cache/{hashlib.md5(_key(j).encode()).hexdigest()}"
    if os.path.exists(f): os.utime(f); return np.frombuffer(zlib.decompress(open(f,"rb").read()),"u1").reshape(HT*3//2,WD)
    y=yuv(_fun(j)); os.makedirs(P.D+"/film.cache",exist_ok=True); open(f+f".{os.getpid()}","wb").write(zlib.compress(y.tobytes(),1)); os.replace(f+f".{os.getpid()}",f); return y
def film(out,fun,n,procs=14,step=1,key=None):
    import av; from multiprocessing import Pool
    with Pool(procs,_start,(fun,key)) as pool, av.open(out,"w",options={"movflags":"+faststart"}) as f:
        s=f.add_stream("libx264",rate=30//step); s.width,s.height,s.pix_fmt=WD,HT,"yuv420p"; c=s.codec_context; c.color_primaries=1; c.color_trc=1; c.colorspace=1; c.color_range=1; s.options={"crf":"14","preset":"medium"}; c.thread_count=4
        for im in pool.imap(_one,range(0,n,step),4):
            v=av.VideoFrame.from_ndarray(im,format="yuv420p"); v.colorspace=1; v.color_range=1
            for q in s.encode(v): f.mux(q)
        for q in s.encode(): f.mux(q)
