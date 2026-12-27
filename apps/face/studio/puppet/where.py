"""where.py: where the drawings are (never in git: they are of the real Benny) and where everything made from them goes."""
import os
HERE=os.path.dirname(os.path.abspath(__file__)); _at=lambda name,folder: os.path.abspath(os.path.expanduser(os.environ.get(name) or os.path.join(HERE,folder)))
ART=_at("BENNY_ART","art"); WORK=_at("BENNY_WORK","work"); os.makedirs(WORK,exist_ok=True)
