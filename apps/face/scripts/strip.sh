#!/bin/bash
# strip.sh FILM OUT.png FROM FPS COUNT COLUMNS WIDTH: pictures of a film side by side
ffmpeg -v error -y -ss $3 -i $1 -frames:v 1 -vf "fps=$4,scale=$7:-1,drawtext=text='%{pts\:flt}':fontsize=18:x=6:y=6,tile=$6x$((($5+$6-1)/$6))" $2
