#!/usr/bin/env python3
"""Holt Widevine-Inhaltsschluessel fuer eine Zattoo-Lizenz-URL.

Liest JSON von stdin: { device, licenseUrl, pssh, userAgent?, referer?, origin? }
Schreibt JSON auf stdout: { keys: [{ kid, key }] } oder { error: "..." }.
"""

import json
import sys


def fail(message):
    print(json.dumps({"error": message}))
    return 1


def main():
    try:
        request = json.load(sys.stdin)
    except Exception as exc:
        return fail(f"invalid_request: {type(exc).__name__}")

    try:
        import requests
        from pywidevine.cdm import Cdm
        from pywidevine.device import Device
        from pywidevine.pssh import PSSH
        from uuid import UUID
    except Exception as exc:
        return fail(f"pywidevine_missing: {type(exc).__name__}")

    try:
        device = Device.load(request["device"])
        cdm = Cdm.from_device(device)
        session_id = cdm.open()
    except Exception as exc:
        return fail(f"device_error: {type(exc).__name__}")

    try:
        try:
            pssh_value = request.get("pssh")
            key_ids = request.get("keyIds") if isinstance(request.get("keyIds"), list) else []
            if pssh_value:
                pssh_box = PSSH(pssh_value)
            elif key_ids:
                pssh_box = PSSH.new(
                    system_id=UUID("edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"),
                    key_ids=[str(kid) for kid in key_ids],
                )
            else:
                return fail("no_pssh_or_kid")
            challenge = cdm.get_license_challenge(session_id, pssh_box)
        except Exception as exc:
            return fail(f"challenge_error: {type(exc).__name__}")

        headers = {}
        extra_headers = request.get("headers") or {}
        if isinstance(extra_headers, dict):
            headers.update({str(k): str(v) for k, v in extra_headers.items()})
        if request.get("userAgent"):
            headers["User-Agent"] = request["userAgent"]
        if request.get("referer"):
            headers["Referer"] = request["referer"]
        if request.get("origin"):
            headers["Origin"] = request["origin"]
        headers["Content-Type"] = "application/octet-stream"

        try:
            response = requests.post(
                request["licenseUrl"],
                data=challenge,
                headers=headers,
                timeout=20,
            )
        except Exception as exc:
            return fail(f"license_network: {type(exc).__name__}")

        if response.status_code != 200 or not response.content:
            return fail(f"license_http_{response.status_code}")

        try:
            cdm.parse_license(session_id, response.content)
        except Exception as exc:
            return fail(f"license_parse: {type(exc).__name__}")

        keys = []
        for key in cdm.get_keys(session_id):
            if key.type != "CONTENT":
                continue
            kid = key.kid.hex
            if kid == "0" * 32:
                continue
            keys.append({"kid": kid, "key": key.key.hex()})

        if not keys:
            return fail("no_content_keys")
        print(json.dumps({"keys": keys}))
        return 0
    finally:
        try:
            cdm.close(session_id)
        except Exception:
            pass


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print(json.dumps({"error": f"unexpected: {type(exc).__name__}"}))
        sys.exit(1)
