"""gitleaks 규칙(gitleaks.toml)을 src/gitleaks.json으로 바꾼다. 규칙을 올릴 때만 손으로 돌린다.

    python3 -I packages/secrets/gitleaks/convert.py <gitleaks.toml> <버전> > packages/secrets/src/gitleaks.json

gitleaks의 정규식은 Go(RE2) 문법이라 JS로 옮긴다. (?i)가 한 군데라도 있으면 전체를 대소문자 없이 본다: 더 넓게 찾는 쪽이다.
curl 규칙 둘은 뺀다: JS에서는 `curl`이 되풀이되는 글에 걸리는 시간이 길이의 제곱으로 는다 (own-rules.ts가 대신한다).
파일 이름으로만 보는 규칙은 뺀다: 우리가 보는 것은 글이라 파일 이름을 모른다.
"""

import json
import re
import sys
import tomllib


SLOW = {"curl-auth-header", "curl-auth-user"}


def convert(pattern):
    flags = "i" if re.search(r"\(\?i[:)]", pattern) else ""
    out = pattern
    for old, new in [
        ("(?i)", ""),
        ("(?i:", "(?:"),
        ("(?-i:", "(?:"),
        ("(?s:.)", r"[\s\S]"),
        ("(?P<", "(?<"),
        ("[[:alnum:]]", "[A-Za-z0-9]"),
        (r"\z", "$"),
    ]:
        out = out.replace(old, new)
    return [out, flags]


def allow(entry):
    # 파일 이름까지 함께 보는 예외는 뺀다
    if entry.get("condition") == "AND" and entry.get("paths"):
        return None
    if not entry.get("regexes") and not entry.get("stopwords"):
        return None
    return {
        "target": entry.get("regexTarget", "secret"),
        "regexes": [convert(r) for r in entry.get("regexes", [])],
        "stopwords": entry.get("stopwords", []),
    }


def main():
    with open(sys.argv[1], "rb") as file:
        source = tomllib.load(file)
    rules = []
    for rule in source["rules"]:
        if "regex" not in rule or "path" in rule or rule["id"] in SLOW:
            continue
        rules.append(
            {
                "id": rule["id"],
                "regex": convert(rule["regex"]),
                "keywords": [k.lower() for k in rule.get("keywords", [])],
                "entropy": rule.get("entropy", 0),
                "group": rule.get("secretGroup", 0),
                "allow": [a for a in map(allow, rule.get("allowlists", [])) if a],
            }
        )
    out = {
        "source": f"https://github.com/gitleaks/gitleaks/blob/{sys.argv[2]}/config/gitleaks.toml",
        "license": "MIT, Copyright (c) 2019 Zachary Rice (packages/secrets/gitleaks/LICENSE)",
        "allow": allow(source["allowlist"]),
        "rules": rules,
    }
    json.dump(out, sys.stdout, ensure_ascii=False, indent=2)
    print()


main()
