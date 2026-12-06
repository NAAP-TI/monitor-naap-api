import json
import sys

config = json.load(sys.stdin)
services = config["services"]
app = services["mvp"]
app.pop("build", None)
app["environment"].pop("NAAP_LOCAL_ADMIN_DEMO", None)
app["pull_policy"] = "never"
services.pop("accounts-admin", None)
services.pop("collector", None)
services.pop("redis", None)
config["volumes"].pop("redis_data", None)
config["secrets"].pop("redis_config", None)
json.dump(config, sys.stdout, indent=2)
print()
