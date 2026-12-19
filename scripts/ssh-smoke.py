"""Exercise system OpenSSH and the real desktop engine against a temporary local host.
See docs/INSTALL.md for setup. Run from the checkout root with port 3400 free.
"""

import asyncio
import base64
import contextlib
import json
import os
import secrets
import socket
import subprocess
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

import asyncssh

if not __debug__:
    raise RuntimeError("Enable assertions for this smoke test.")
with socket.socket() as check:
    check.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    check.bind(("127.0.0.1", 3400))
http = urllib.request.build_opener(urllib.request.ProxyHandler({}))
env_base = {k: v for k, v in os.environ.items() if not k.startswith(("LANKA_", "NODE_CHANNEL_"))}

ip = "127.0.0.1"


def port():
    with socket.socket() as s:
        s.bind((ip, 0))
        return s.getsockname()[1]


backend, ep = port(), port()
while ep == backend:
    ep = port()
origin = "http://127.0.0.1:3400"
engine = "http://127.0.0.1:" + str(ep)
authorized = None


class LocalServer(asyncssh.SSHServer):
    def connection_made(self, conn):
        self.conn = conn

    def public_key_auth_supported(self):
        return True

    def validate_public_key(self, user, key):
        return user == "tester" and key == authorized

    def connection_requested(self, host, p, *other):
        assert (host, p) == (ip, 3400)
        return self.conn.forward_connection(ip, backend)


def api(path="/api/ssh", data=None, base=engine):
    req = urllib.request.Request(
        base + path,
        data=None if data is None else json.dumps(data).encode(),
        headers={
            "origin": base,
            "Content-Type": "application/json",
            "cookie": "lanka-engine=" + secret if base == engine else "",
        },
    )
    return json.load(http.open(req, timeout=12))


async def wait(status):
    for _ in range(90):
        try:
            state = api()
            if state["status"] == status:
                return state
        except OSError:
            pass
        await asyncio.sleep(0.2)
    raise RuntimeError("did not reach " + status + " last " + str(api().get("message")))


async def run(d):
    global authorized
    # Match the desktop protocol with an ephemeral sealing key. No OS keychain access.
    vault = base64.b64encode(secrets.token_bytes(32)).decode()
    with contextlib.ExitStack() as stack:

        def launch(name, **extra):
            env = env_base.copy()
            env.update(
                HOME=d,
                USERPROFILE=d,
                CLAUDE_CONFIG_DIR=d + "/claude-home",
                CODEX_HOME=d + "/codex-home",
                LANKA_HOST_BIND=ip,
                **extra,
            )
            proc = subprocess.Popen(
                ["target/debug/lanka-" + name],
                env=env,
                stdin=subprocess.PIPE if name == "engine" else subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )

            def stop():
                if proc.poll() is not None:
                    return
                if proc.stdin is not None:
                    proc.stdin.close()
                else:
                    proc.terminate()
                try:
                    proc.wait(timeout=12)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()
                    raise

            stack.callback(stop)
            if proc.stdin is not None:
                proc.stdin.write((json.dumps({"t": "vault", "key": vault}) + "\n").encode())
                proc.stdin.flush()
            return stop

        def start():
            return launch(
                "engine",
                LANKA_DB=d + "/journal.sqlite",
                LANKA_DATA_DIR=d,
                LANKA_LIBRARY=d + "/library",
                LANKA_PORT=str(ep),
                LANKA_ENGINE_KEY=secret,
                LANKA_VAULT="app",
                LANKA_ENGINE_REPORT="stdio",
            )

        launch(
            "host",
            LANKA_HOST_DATA=d + "/server",
            LANKA_HOST_URL=origin,
            LANKA_HOST_PORT=str(backend),
            LANKA_HOST_WEB_ADMIN="1",
        )
        stop = start()
        hk = asyncssh.generate_private_key("ssh-ed25519")
        ssh = await asyncssh.listen(ip, 0, server_factory=LocalServer, server_host_keys=[hk])
        stack.callback(ssh.close)
        await wait("off")
        key = api(data={"action": "key"})["publicKey"]
        cfg = {
            "action": "connect",
            "host": ip,
            "port": ssh.get_port(),
            "user": "tester",
            "auto": True,
            "hostKey": hk.export_public_key().decode().strip(),
        }
        api(
            data={
                **cfg,
                "hostKey": asyncssh.generate_private_key("ssh-ed25519").export_public_key().decode().strip(),
            }
        )
        assert "key mismatch" in (await wait("retrying"))["message"]
        api(data=cfg)
        assert "authorize" in (await wait("retrying"))["message"]
        authorized = asyncssh.import_public_key(key)
        await wait("connected")
        assert (await asyncio.to_thread(api, "/health", None, origin))["ok"]
        assert (
            await asyncio.to_thread(
                api,
                "/api/access-requests",
                {"name": "Demo", "email": "demo@example.test"},
                origin,
            )
        )["ok"]
        print("SSH through real OpenSSH to Lanka health and access request passed")
        r, w = await asyncio.open_connection(ip, 3400)
        w.write(
            b"GET /sync HTTP/1.1\r\nHost: 127.0.0.1:3400\r\nOrigin: http://127.0.0.1:3400\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n"
        )
        await w.drain()
        assert (await asyncio.wait_for(r.readline(), 5)).startswith(b"HTTP/1.1 101")
        print("WebSocket upgrade passed")
        w.close()
        await w.wait_closed()
        stop()
        await asyncio.sleep(0.5)
        stop = start()
        await wait("connected")
        print("Restart and reconnect passed")
        assert api(data={"action": "stop"})["status"] == "paused"
        await asyncio.sleep(0.3)
        with socket.socket() as s:
            assert s.connect_ex((ip, 3400)) != 0
        api(data={"action": "reconnect"})
        await wait("connected")
        assert api(data={"action": "forget"}) == {"status": "off"}
        assert not Path(d, "ssh", "identity").exists()
        print("Stop, reconnect and forget passed")
        authorized = asyncssh.import_public_key(api(data={"action": "key"})["publicKey"])
        api(data=cfg)
        await wait("connected")
        hostenv = {
            **env_base,
            "LANKA_HOST_DATA": d + "/server",
            "LANKA_HOST_URL": origin,
            "LANKA_HOST_PORT": str(backend),
        }

        def cli(*args):
            return json.loads(subprocess.check_output(["target/debug/lanka-host", *args, "--json"], env=hostenv))

        first = cli("first-admin", "Demo", "--team", "Station")
        await asyncio.to_thread(
            api,
            "/api/join",
            {
                "host": origin,
                "token": first["link"].split("/")[-1],
                "password": first["password"],
            },
        )
        project = api("/api/projects", {"name": "Demo build"})
        api(
            "/api/canvases",
            {
                "projectId": project["id"],
                "title": "Station review",
                "template": "engineering-review",
            },
        )
        await asyncio.to_thread(api, "/api/projects/" + project["id"] + "/publish", {"host": origin})
        print("Real invitation, registration and project publication passed")
        try:
            api(data={"action": "forget"})
        except urllib.error.HTTPError as ex:
            assert ex.code == 400
        else:
            raise AssertionError("Profile lock missing")
        print("In-use profile lock passed")
        await asyncio.sleep(0.8)
        assert cli("health")["projects"] == 1
        stop()
        with socket.socket() as busy:
            busy.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            busy.bind((ip, 3400))
            busy.listen()
            busy.setblocking(False)
            stop = start()
            assert "in use" in (await wait("paused"))["message"]
            account = (await asyncio.to_thread(api, "/api/accounts?check=1"))["accounts"][0]
            assert account["offline"]
            await asyncio.sleep(0.2)
            try:
                busy.accept()
            except BlockingIOError:
                pass
            else:
                raise AssertionError("Engine contacted a different listener")
        api(data={"action": "reconnect"})
        await wait("connected")
        account = (await asyncio.to_thread(api, "/api/accounts?check=1"))["accounts"][0]
        assert account["state"] == "signed-in" and not account.get("offline")
        print("Saved account, occupied port protection and session recovery passed")
        stop()


if __name__ == "__main__":
    secret = secrets.token_urlsafe(24)
    with tempfile.TemporaryDirectory() as d:
        asyncio.run(run(d))
