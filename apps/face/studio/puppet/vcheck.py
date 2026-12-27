"""vcheck.py VIDEO SHEET.png [COLUMNS WIDTH PICTURES]   moments from the finished video, and where neighbouring pictures differ far more than around them"""
import sys,av,numpy as np; from PIL import Image,ImageDraw
v,out=sys.argv[1:3]; cols,w,n=(list(map(int,sys.argv[3:]))+[6,420,30][len(sys.argv)-3:])[:3]; c=av.open(v); s=c.streams.video[0]; s.thread_type="AUTO"; N=s.frames; pick={round(i*(N-1)/(n-1)):i for i in range(n)}; h=w*s.height//s.width; sh=Image.new("RGB",(cols*w,-(-n//cols)*h)); d=ImageDraw.Draw(sh); last=None; D=[]
for k,f in enumerate(c.decode(s)):
    g=f.reformat(320,200,"gray").to_ndarray().astype("f4"); D.append(0 if last is None else np.abs(g-last).mean()); last=g
    if k in pick: i=pick[k]; sh.paste(f.to_image().resize((w,h),Image.LANCZOS),(i%cols*w,i//cols*h)); d.text((i%cols*w+5,i//cols*h+3),f"{k/30:.1f}s",fill=(90,40,60))
sh.save(out); D=np.array(D); M=np.array([np.median(D[max(0,i-6):i+7]) for i in range(len(D))]); r=D/(M+.12); j=np.argsort(-r)[:8]; print(N,s.width,s.height,float(s.average_rate)); print("strongest jumps:",[(round(i/30,2),round(float(D[i]),2),round(float(r[i]),1)) for i in j]); print("standing still longer than .3 s:",[round(i/30,1) for i in range(9,len(D)) if D[i-8:i+1].max()<.003][:10])
