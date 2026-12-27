import logging

import uvicorn

from . import config
from .server import create_app

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
# It warns on nearly every sentence, about nothing that matters here.
logging.getLogger("phonemizer").setLevel(logging.ERROR)
uvicorn.run(create_app(), host=config.HOST, port=config.PORT, access_log=False, log_level="warning")
