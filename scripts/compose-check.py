"""Resolve the deployment files without starting Docker or reading an operator's .env."""
import json
import os
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
CLI = [os.environ["COMPOSE_CLI"]] if os.getenv("COMPOSE_CLI") else ["docker", "compose"]
ENV = {k: v for k, v in os.environ.items() if not k.startswith(("LANKA_", "COMPOSE_"))}
PUBLIC = "https://lanka.example.com"
PRIVATE = "http://127.0.0.1:3400"
VERSION = json.loads((ROOT / "package.json").read_text())["version"]
IMAGE = f"ghcr.io/ylitalojuha/lanka-host:{VERSION}"


def resolve(*files, url=PUBLIC, **settings):
    args = [*CLI, "--env-file", "/dev/null", "-p", "lanka-check"]
    for file in files:
        args += ["-f", file]
    output = subprocess.check_output(
        [*args, "config", "--format", "json"], cwd=ROOT,
        env={**ENV, "LANKA_HOST_URL": url, **settings},
    )
    return json.loads(output)["services"]


for url in (PUBLIC, PRIVATE):
    source = resolve("compose.yaml", url=url)["lanka"]
    image = resolve("compose.image.yaml", url=url)["lanka"]
    assert image.pop("image") == IMAGE
    assert source.pop("build")["context"] == str(ROOT)
    assert source == image, "Keep source and image runtime settings identical"
    assert image["environment"]["LANKA_HOST_URL"] == url
    assert image["read_only"] and image["cap_drop"] == ["ALL"]
    assert image["volumes"][0]["target"] == "/var/lib/lanka"
    port, = image["ports"]
    assert (port["host_ip"], str(port["published"]), port["target"]) == ("127.0.0.1", "3400", 3400)

for base in ("compose.yaml", "compose.image.yaml"):
    services = resolve(base, "compose.caddy.yaml", "compose.smtp.yaml",
                       LANKA_HOST_SMTP_HOST="smtp.example.org", LANKA_HOST_SMTP_USER="test",
                       LANKA_HOST_SMTP_FROM="test@example.org", LANKA_SMTP_SECRET_PATH="/dev/null")
    assert not services["lanka"].get("ports")
    assert {p["target"] for p in services["caddy"]["ports"]} == {80, 443}
    assert services["lanka"]["environment"]["LANKA_HOST_SMTP_PASSWORD_FILE"].startswith("/run/secrets/")
print("Compose source, image, SSH, Caddy and SMTP settings passed.")
