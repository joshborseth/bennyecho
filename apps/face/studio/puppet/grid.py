"""grid.py: crop(drawing 4x, x0,y0,x1,y1, size, step) with lines and numbers in drawing px, to read places off"""
import cv2
def crop(G,x0,y0,x1,y1,k,step):
    c=cv2.resize(G[y0*4:y1*4,x0*4:x1*4],None,fx=k/4,fy=k/4,interpolation=cv2.INTER_CUBIC)
    for x in range((x0+step-1)//step*step,x1,step): cv2.line(c,((x-x0)*k,0),((x-x0)*k,c.shape[0]),(0,190,0),1); cv2.putText(c,str(x),((x-x0)*k+2,10),0,.38,(0,0,255),1)
    for y in range((y0+step-1)//step*step,y1,step): cv2.line(c,(0,(y-y0)*k),(c.shape[1],(y-y0)*k),(0,190,0),1); cv2.putText(c,str(y),(2,(y-y0)*k-2),0,.38,(0,0,255),1)
    return c
