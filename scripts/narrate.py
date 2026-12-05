#!/usr/bin/env python3
"""Generate the v3 narration with edge-tts, one mp3 per scene.

    python3 scripts/narrate.py build-video/v3

Writes <out>/voice/NN.mp3 and <out>/voice.json with the measured duration of
each line (read back from the encoded file, not estimated), so the assembly can
cut each scene to exactly the length of its sentence.
"""
import asyncio
import json
import os
import re
import subprocess
import sys

import edge_tts

VOICE = os.environ.get("VOICE", "en-US-AndrewNeural")
RATE = os.environ.get("RATE", "-4%")

LINES = [
    ("00-hero", "Liquidation is an accident. Parachute reads any live perp position and covers it at the liquidation price, with a prediction market that pays when the price touches it. Everything here is on chain, with play money on devnet."),
    ("01-replay", "December fourth, twenty two forty five. SOL printed fifty two eighty five in five minutes. Three real positions on the leaderboard had their liquidation price inside that candle. The close was fifty six oh nine, so a closing-price cover paid nothing."),
    ("02-touch", "So we built the instrument that actually pays. A cover that settles on a published, re-verifiable rule: did SOL touch your liquidation price, any minute, before expiry. The rule is one public API query, the evidence goes into the settlement transaction, and both prices sit side by side."),
    ("03-rail", "This is a real trader's live position on Jupiter Perps. Read only. No signature, no wallet connection. The ladder fills with their own liquidation price."),
    ("04-buy", "Then one button. Quote, simulate, sign, send, confirm. Six steps, each one visible, each one on chain, with the transaction link to prove it."),
    ("05-invariant", "One dollar of cover is one dollar in escrow. Every live market's vault is measured against the tokens it owes. Here, twenty of twenty above one."),
    ("06-why", "Liquidity decays with the square root of time, so an underwriter's capital is released on a schedule. And a market opens on any strike in seconds, with no maker to find, no listing, and no liquidity provider to sign up."),
    ("07-proof", "Markets, settlements, claims and fees. Every number is a devnet transaction, including the ones that make the numbers look small. And the keeper's rule can be re-run by anyone."),
    ("08-sdk", "Three lines to put a cover on any perp bot. Read the position, price the cover, done."),
    ("09-title", "Parachute. Give your perp a parachute."),
]


def duration(path):
    """Read the duration ffmpeg reports for the encoded mp3."""
    out = subprocess.run(
        [os.environ.get("FFMPEG", "ffmpeg"), "-i", path, "-f", "null", "-"],
        capture_output=True,
        text=True,
    ).stderr
    m = re.search(r"Duration: (\d+):(\d+):(\d+\.\d+)", out)
    if not m:
        return 0.0
    h, mnt, sec = m.groups()
    return int(h) * 3600 + int(mnt) * 60 + float(sec)


async def main():
    out_dir = sys.argv[1] if len(sys.argv) > 1 else "build-video/v3"
    voice_dir = os.path.join(out_dir, "voice")
    os.makedirs(voice_dir, exist_ok=True)
    report = []
    for key, text in LINES:
        path = os.path.join(voice_dir, f"{key}.mp3")
        last = None
        for attempt in range(4):
            try:
                voice = VOICE if attempt < 2 else "en-US-GuyNeural"
                communicate = edge_tts.Communicate(text, voice, rate=RATE)
                await communicate.save(path)
                if duration(path) > 0.5:
                    last = None
                    break
            except Exception as exc:  # the service drops connections now and then
                last = exc
            await asyncio.sleep(1.5 + attempt * 2)
        if last is not None:
            raise last
        d = duration(path)
        report.append({"scene": key, "text": text, "file": path, "seconds": round(d, 3)})
        print(f"{key}: {d:5.2f}s  {text[:60]}…")
    with open(os.path.join(out_dir, "voice.json"), "w") as f:
        json.dump(report, f, indent=1)
    print(f"total narration {sum(r['seconds'] for r in report):.1f}s")


if __name__ == "__main__":
    asyncio.run(main())
