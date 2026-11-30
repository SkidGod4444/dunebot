#!/usr/bin/env python3
"""Compresses messages_fixture.swift's output (long runs of "x" become <x*N> in the text and
<78*N> in the hex), and expands it again for tests (expand())."""
import json, re, sys

def compress(items):
    for it in items:
        it["text"] = re.sub(r"x{64,}", lambda m: f"<x*{len(m.group())}>", it["text"])
        it["hex"] = re.sub(r"(?:78){64,}", lambda m: f"<78*{len(m.group()) // 2}>", it["hex"])
    return items

def expand(it):
    text = re.sub(r"<x\*(\d+)>", lambda m: "x" * int(m.group(1)), it["text"])
    hexs = re.sub(r"<78\*(\d+)>", lambda m: "78" * int(m.group(1)), it["hex"])
    return text, bytes.fromhex(hexs)

if __name__ == "__main__":
    items = compress(json.load(sys.stdin))
    print(json.dumps(items, ensure_ascii=False, indent=0))
