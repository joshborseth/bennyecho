"""Downloads the kitten Benny is built from (BlenderKit, free, royalty-free licence, no account needed).

python fetch.py OUT.blend        --check only asks whether it is still there
"""
import json
import sys
import urllib.request as web
import uuid

ASSET = "67f55944-a088-48de-8a60-6132547cbf75"
HEAD = {"User-Agent": "Mozilla/5.0"}


def ask(url):
    return web.urlopen(web.Request(url, headers=HEAD), timeout=60)


found = json.load(ask(f"https://www.blenderkit.com/api/v1/search/?query=asset_base_id:{ASSET}"))["results"]
kitten = next(r for r in found if r["assetBaseId"] == ASSET)
print(kitten["name"], "| free:", kitten["isFree"], "| licence:", kitten["license"])
if sys.argv[1] != "--check":
    file = next(f for f in kitten["files"] if f["fileType"] == "blend")
    link = json.load(ask(f"{file['downloadUrl']}?scene_uuid={uuid.uuid4()}"))["filePath"]
    with ask(link) as r, open(sys.argv[1], "wb") as out:
        out.write(r.read())
