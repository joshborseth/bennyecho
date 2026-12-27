"""parts.py: takes the golden picture and its expression drawings apart (once) -> parts.npz.  Coordinates everywhere: golden px (512 x 640), S px each here."""
import cv2, numpy as np
from where import ART,WORK
from scipy.interpolate import splprep, splev
P=ART+"/"; S=2; W,H=512*S,640*S
def spl(p,n=48):
    p=np.array(p,"f8"); t,_=splprep(p.T,s=0,k=3); u=np.linspace(0,1,400); q=np.stack(splev(u,t),1); d=np.r_[0,np.hypot(*np.diff(q,axis=0).T).cumsum()]
    return np.stack([np.interp(np.linspace(0,d[-1],n),d,q[:,i]) for i in(0,1)],1)
def fun(p): p=np.array(p,"f8"); return np.interp(np.arange(W)/S,p[:,0],p[:,1])            # y for every column
def poly(*c,grow=0,soft=0):
    m=np.zeros((H,W),"u1"); q=np.concatenate(c); cv2.fillPoly(m,[np.round(q*S*16).astype("i4")],255,cv2.LINE_AA,4); m=m.astype("f4")/255
    if grow: m=cv2.dilate(m,cv2.getStructuringElement(2,(2*grow+1,)*2))
    return cv2.GaussianBlur(m,(0,0),soft) if soft else m
EYE=dict(
 L=dict(up_out=[(152,177.5),(155,174.5),(160,169),(165,165),(170,161.5),(175,159.8),(179,159.3),(183,160),(187,162),(191,165),(195,169.5),(198,174),(201,180),(203,186),(204.5,190.5),(206.5,193.8)],
  up_in=[(158,179.5),(160,176),(164,171.5),(168,167.7),(172,166),(176,164.9),(180,164.4),(184,165.2),(188,167),(191,170),(194,173.5),(197,178),(199,182),(200.8,186),(201.2,189.5),(200.5,191.5)],
  lo_in=[(158,179.5),(158.5,183),(160.3,186.5),(163,189.3),(167,192.5),(172,195.6),(176,197.2),(181,198),(186,197.9),(190,197),(194,195.3),(198,193.3),(200.5,191.5)],
  lo_out=[(154.5,180),(157,185),(160,189.5),(164,193),(168,195.9),(173,198.2),(178,199.6),(183,199.9),(188,199.5),(192,198.4),(196,196.7),(200,194.3),(203,191.5)],
  sh_top=[(144,177),(148,181),(152,184),(156,186),(160,187.3),(165,188.5),(170,189.1),(177,189.3),(184,188.8),(190,187.8),(195,186.5),(199,185.5),(202,186),(207,193)],
  sh_bot=[(144,177.2),(147,182),(150,185),(154,187.8),(158,189.6),(163,191),(169,192),(177,192.4),(184,191.8),(190,190.6),(196,189.4),(200.5,189.2),(204,191),(207,193.4)],
  ha_top=[(152.7,183.2),(154.2,181.5),(160,177.1),(165,175.4),(170,174.4),(175.8,174.1),(181.7,174.4),(187.5,175.4),(193.3,177.1),(200,180),(205.8,184.6),(211,189.6)],
  ha_bot=[(152.5,183.8),(155.4,183.5),(160,182.1),(165,181),(170,180.3),(175.8,180),(181.7,180.3),(187.5,181.4),(193.3,183.1),(200,186.3),(205.8,189.2),(209.6,191.9)],
  iris=(181.7,175,17,24.5), lash=[(141,175),(150,181),(160,185.5),(203,183.5),(203.5,192),(195,196),(185,202),(150,202),(138,196),(138,189),(145,186)]),
 R=dict(up_out=[(254.2,181),(254.4,176),(254.6,170),(255.3,163),(257.3,157),(260,152),(264,147.6),(268,144.6),(273,142.8),(278,142.4),(283,143.6),(288,146.2),(292,149),(296,152.2),(299,153.8)],
  up_in=[(256.6,171),(257.8,166),(258.6,161),(260.2,157),(263,153.2),(267,150.5),(271,149),(275,148.3),(279,148.8),(283,150),(287,152),(290.5,154.8),(293.3,158.3)],
  lo_in=[(256.6,171),(257.8,174.5),(260,177.5),(264,180.7),(268,182.7),(272,183.3),(277,183),(282,181.6),(286,179.2),(290,175.6),(292.6,172),(294.2,168),(294.9,164),(294.4,160.5),(293.3,158.3)],
  lo_out=[(254.3,177),(256,180.8),(259,182.9),(262,184.2),(267,185.4),(273,185.8),(279,185),(284,183.2),(288,180.4),(292,176.2),(295,171),(296.9,165),(297,160),(295.8,155.8)],
  sh_top=[(255,183.7),(257.2,180.9),(261.3,179.8),(266.3,179.7),(273,179.5),(280.5,179),(288,177.5),(294.7,175.4),(301.3,172.7),(307.2,169),(311.3,164.6),(315,158.3)],
  sh_bot=[(255,184.2),(257.2,183),(261.3,182.6),(266.3,182.9),(273,183.1),(280.5,182.7),(288,181.3),(294.7,179.2),(301.3,176.2),(307.2,172.3),(312,167),(315,158.4)],
  ha_top=[(256.8,183.8),(259.7,179.2),(264.7,172.5),(269.7,167.5),(275.5,162.7),(281.3,159.2),(288,156.4),(294.7,154.6),(301.3,153.8),(306.3,154.3),(310.5,155.7),(313.2,157.3)],
  ha_bot=[(257.6,184.6),(262.2,182.8),(265.5,179.6),(269.7,175.8),(275.5,170.8),(281.3,166.8),(288,163.3),(294.7,160.8),(301.3,159.5),(308,158.5),(313.2,157.7)],
  iris=(273.5,160,17,24.5), lash=[(256.5,177.5),(275,177),(290,174),(303,169),(310,162),(314,156),(317,164),(325,167),(323,177),(318,186),(300,189),(285,189),(283,185.5),(258,185)]))
UG=[(170,238),(177,247),(181,256),(187,262),(195,264),(205,263.3),(215,259.8),(225,252.5),(232,246.5),(234.5,245),(240,246.5),(248,249.5),(256,252),(265,253),(272,252.5),(278,251),(285,247.5),(289,243),(293,236),(300,228)]
UO=[(170,240),(177,247),(181,251.5),(190,254.5),(197,254.6),(205,253.8),(212,251.3),(220,246),(230,240.5),(233.5,239.5),(236,240),(243,242.3),(250,244.8),(258,246.1),(265,246.2),(271,245.5),(277,244),(283,241.5),(289,237),(293,232),(300,226)]
LO=[(170,240),(177,247),(181,252.5),(189,256.5),(195,263.5),(200,270.5),(205,277),(210,283.5),(215,290),(220,294),(225,296),(232,296.8),(240,296.2),(247,294.3),(254,291),(260,285.5),(265,278.5),(270,270),(275,262),(280,253.5),(285,245),(289,238),(293,232),(300,226)]
UR=[(170,226),(184,238),(189,244.5),(195,250.5),(200,254),(205,255.8),(210,256.3),(217,254.5),(222,252),(227,247),(231,242),(233.5,238.5),(236,241),(241,245),(246,248.5),(252,251),(259,251.8),(266,251),(272,248.3),(278,243.5),(283,237.5),(287,229),(300,215)]
LR=[p for p in UR if p[0]<223]+[(223.5,252.5),(225,258),(230,262.8),(236,264.8),(242,263.4),(247,259),(249.5,251.5)]+[p for p in UR if p[0]>250]
TAIL=[(445.2,352),(445,362),(444.2,371),(442,382),(438.5,393),(434.5,402),(431.5,413.5),(428,406),(424.5,398),(421.5,392),(420,398),(418,403),(419,412),(419.5,421),(424,428),(431,438),(438.5,449),(444.5,461),(447.5,471),(450.3,485),(450.3,500),(449,511),(447,521),(443.5,533),(438.5,546),(470,560),(512,540),(512,330),(460,330)]

def laplace(img,m):
    """Fills the mask smoothly from its rim."""
    ys,xs=np.where(m); a,b,c,d=ys.min()-3,ys.max()+4,xs.min()-3,xs.max()+4; I=cv2.inpaint((img[a:b,c:d]*255).astype("u1"),m[a:b,c:d].astype("u1"),4,cv2.INPAINT_TELEA).astype("f4")/255; k=m[a:b,c:d]>0; src=img[a:b,c:d]; I[~k]=src[~k]
    for _ in range(3000): J=(np.roll(I,1,0)+np.roll(I,-1,0)+np.roll(I,1,1)+np.roll(I,-1,1))/4; I[k]=J[k]
    o=img.copy(); o[a:b,c:d]=I; return o
def build():
    big={n:cv2.imread(P+n+"4.png") for n in("golden","shut","happy","open","oh")}; pic={n:cv2.resize(b,(W,H),interpolation=cv2.INTER_AREA).astype("f4")/255 for n,b in big.items()}; G=pic["golden"]; out={}
    # the cat's outline
    f=big["golden"].astype("f4")/255; hsv=cv2.cvtColor(f,cv2.COLOR_BGR2HSV); h,s,v=hsv[...,0],hsv[...,1],hsv[...,2]; bg=(s>.13)&((h<42)|(h>345))&(v>.62); HH,WW=bg.shape
    n,l=cv2.connectedComponents(bg.astype("u1"),connectivity=4); ids={l[y,x] for y,x in((9,9),(9,-9),(HH//2,9),(-9,9),(-9,-9),(HH//2,-9),(2320,60),(2300,1980),(-40,1000))}-{0}; cat=~np.isin(l,list(ids))
    n,l,st,_=cv2.connectedComponentsWithStats(cat.astype("u1"),connectivity=8); cat=l==1+st[1:,4].argmax(); cat=cv2.morphologyEx(cat.astype("u1"),cv2.MORPH_CLOSE,np.ones((5,5),"u1"))
    peachy=(s>.07)&((h<45)|(h>340))&(v>.45); rim=cv2.erode(cat,np.ones((9,9),"u1"))==0; bad=(cat>0)&rim&peachy                                                  # rim pixels with wall colour in them
    ok=((cat>0)&~bad).astype("u1"); _,lab=cv2.distanceTransformWithLabels(1-ok,cv2.DIST_L2,5,labelType=cv2.DIST_LABEL_PIXEL); ix=np.zeros(lab.max()+1,"i8"); fl=np.flatnonzero(ok); ix[lab.ravel()[fl]]=fl; clean=f.reshape(-1,3)[ix[lab]].reshape(f.shape)
    a=cv2.resize(cv2.erode(cat,np.ones((3,3),"u1")).astype("f4"),(W,H),interpolation=cv2.INTER_AREA); C=cv2.resize(clean,(W,H),interpolation=cv2.INTER_AREA)
    # tail behind, drawn on under the body
    t=poly(np.array(TAIL,"f8"),soft=.6); hard=(t>.5)&(a>.5); body=a*(1-t); far=cv2.erode(hard.astype("u1"),np.ones((5,5),"u1"))>0; T=C.copy(); ta=a*t
    for y in range(int(340*S),int(556*S)):
        xs=np.flatnonzero(far[y])
        if len(xs)<6: continue
        x0=xs[0]; n=min(x0-10,45*S); src=np.clip(x0+np.arange(1,n+1)*.8,x0,min(x0+30*S,xs[-1]-6 if xs[-1]-6>x0 else x0)).astype(int); T[y,x0-n:x0]=C[y,src][::-1]; ta[y,x0-n:x0+3]=np.maximum(ta[y,x0-n:x0+3],a[y,x0+3])
    back=spl([(446.5,358.2),(436,353.5),(424,353),(412,360),(404,376),(400,400),(400,440),(405,480),(414,515),(424,532),(436,542)]); hp=poly(back,np.array([(440,543.5),(447,532),(453,515),(456,480),(457,366)],"f8")); keep=(hard&(cv2.erode(hard.astype("u1"),np.ones((3,3),"u1"))>0)); ta=np.maximum(a*t,hp*(1-0*t))
    ta=np.where(poly(np.array([(446,300),(540,300),(540,357),(446,357)],"f8"))>0,a*t,ta); D=np.where(keep[...,None],C,np.array([.165,.155,.155],"f4")); wgt=keep.astype("f4"); D2=cv2.GaussianBlur(C*(wgt*(C.mean(2)<.45))[...,None],(0,0),16)/(cv2.GaussianBlur(wgt*(C.mean(2)<.45),(0,0),16)[...,None]+1e-3)
    ws=cv2.GaussianBlur(cv2.erode(keep.astype("u1"),np.ones((5,5),"u1")).astype("f4"),(0,0),1.6)[...,None]*keep[...,None]; body_side=poly(np.array([(440,330),(449,357),(449,372),(447,385),(442,398),(437,415),(446,440),(455,470),(456,505),(450,540),(440,560),(380,560),(380,330)],"f8"),soft=1.)[...,None]; D2=np.minimum(D2,.42); T=C*(1-body_side*(1-ws))+D2*body_side*(1-ws)
    ink=np.zeros((H,W),"u1"); cv2.polylines(ink,[np.round(back*S*16).astype("i4")],False,255,5,cv2.LINE_AA,4); ink=(ink/255*(1-(a*t>.5)))[...,None]; T=T*(1-ink)+.02*ink
    out.update(body=C,body_a=body,tail=T,tail_a=ta)
    # eyes
    skins=dict(shut=pic["shut"],happy=pic["happy"])
    skins["shut"]=laplace(skins["shut"],poly(np.array([(258,157),(266,157),(263,177.5),(257.5,177.5)],"f8"))>.2)
    for e,E in EYE.items():
        q={k:spl(v) for k,v in E.items() if "_" in k and k!="iris"}; out.update({f"{e}_{k}":v for k,v in q.items()})
        skins["shut"]=laplace(skins["shut"],poly(np.array(E["lash"],"f8"))>.2); skins["happy"]=laplace(skins["happy"],poly(q["ha_top"],q["ha_bot"][::-1],grow=3)>.2)
        op=poly(q["up_in"],q["lo_in"][::-1]); x,y=np.meshgrid(np.arange(W)/S,np.arange(H)/S); cx,cy,ax,ay=E["iris"]; r=np.hypot((x-cx)/ax,(y-cy)/ay); lum=G.mean(2)
        known=(cv2.erode((op>.95).astype("u1"),np.ones((3,3),"u1"))>0); disc=cv2.GaussianBlur((r<1.0).astype("f4"),(0,0),.7)
        # the iris, completed where lid and corner hide it
        need=(r<1.12)&~(known&(r<1.0)); near=(r<1.0)&known; _,lab=cv2.distanceTransformWithLabels(1-near.astype("u1"),cv2.DIST_L2,5,labelType=cv2.DIST_LABEL_PIXEL); fl=np.flatnonzero(near); ix=np.zeros(lab.max()+1,"i8"); ix[lab.ravel()[fl]]=fl
        I=G.reshape(-1,3)[ix[lab]].reshape(G.shape); I=np.where(need[...,None],cv2.GaussianBlur(I,(0,0),1.5),G); ring=np.clip((r-.86)/.07,0,1)*need*(~known); I=I*(1-ring[...,None])+np.array([.03,.01,.01])*ring[...,None]
        # the white of the eye behind it
        white=known&(r>1.10)&(lum>.55); hole=(op>.02)&~white; hole=cv2.dilate(hole.astype("u1"),np.ones((3,3),"u1")); B=laplace(np.where(white[...,None],G,np.array([.985,.965,.955],"f4")),((r<1.14)&(op>.02)).astype("u1"))
        out.update({f"{e}_iris":I.astype("f4"),f"{e}_disc":disc,f"{e}_white":B.astype("f4"),f"{e}_open":op})
        g=poly(q["up_out"],q["lo_out"][::-1],grow=3,soft=1.2); out[f"{e}_gone"]=(np.minimum(1,g*1.15)*(1-(1-np.clip((x-257)/3.5,0,1))*np.clip((y-171)/6,0,1) if e=="R" else 1)).astype("f4")
        c=np.array([cx,cy]); rr=np.hypot((x-c[0])/40,(y-(c[1]+6))/36); z=np.clip((1-rr)/.30,0,1); z=z*z*(3-2*z)*(np.clip((x-252)/9,0,1) if e=="R" else np.clip((209-x)/9,0,1)); out[f"{e}_zone"]=z.astype("f4")
    zz=np.maximum(out["L_zone"],out["R_zone"])
    for k in skins:
        d=G-skins[k]; good=(np.abs(d).max(2)<.13)&(zz<.35)&(np.maximum(out["L_gone"],out["R_gone"])<.01); w=good.astype("f4"); f=lambda sg:(cv2.GaussianBlur(d*w[...,None],(0,0),sg),cv2.GaussianBlur(w,(0,0),sg)[...,None]); n1,d1=f(9); n2,d2=f(30); low=(n1+.15*n2)/(d1+.15*d2+1e-4); out["skin_"+k]=np.clip(skins[k]+low,0,1).astype("f4")
    out.update(open=pic["open"],oh=pic["oh"],golden=G,UG=fun(UG),UO=fun(UO),LO=fun(LO),UR=fun(UR),LR=fun(LR)); np.savez(WORK+"/parts.npz",**out); return out
if __name__=="__main__":
    o=build(); sh=lambda a:(np.clip(a,0,1)*255).astype("u1"); dark=np.array([.35,.2,.2]); comp=lambda c,a:sh(c*a[...,None]+dark*(1-a[...,None]))
    cv2.imwrite(WORK+"/p1.png",cv2.resize(np.hstack([comp(o["body"],o["body_a"]),comp(o["tail"],o["tail_a"])]),None,fx=.75,fy=.75,interpolation=cv2.INTER_AREA))
    R=dict(L=(135,140,220,215),R=(243,125,328,200)); rows=[]
    for e,(x0,y0,x1,y1) in R.items():
        c=lambda I:cv2.resize(sh(I[y0*S:y1*S,x0*S:x1*S]),None,fx=2.6,fy=2.6,interpolation=cv2.INTER_CUBIC); G=o["golden"].copy()
        for k,col in dict(up_out=(0,0,1),up_in=(0,1,0),lo_in=(0,1,1),lo_out=(1,0,1)).items(): cv2.polylines(G,[np.round(o[f"{e}_{k}"]*S*16).astype("i4")],False,col,1,cv2.LINE_AA,4)
        rows.append(np.hstack([c(G),c(o[f"{e}_iris"]*o[f"{e}_disc"][...,None]+.5*(1-o[f"{e}_disc"][...,None])),c(o[f"{e}_white"]),c(o["skin_shut"]),c(o["skin_happy"])]))
    cv2.imwrite(WORK+"/p2.png",np.vstack(rows))
