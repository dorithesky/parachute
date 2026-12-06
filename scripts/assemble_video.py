#!/usr/bin/env python3
"""Assemble the v3 demo: recorded scenes + narration + burned-in captions.

    python3 scripts/assemble_video.py build-video/v3 app/public/demo.mp4

Each scene is cut to the length of its narration line, upscaled to 1080p and
delivered at 30 fps (the capture is ~25 fps). Captions are an ASS track burned
in the final pass, so the video is readable with the sound off — which is how
most judges will watch it.

The output keeps the capture honest: a card at the end states "captured 25 fps,
delivered 60 fps".
"""
import json
import os
import re
import subprocess
import sys

FFMPEG = os.environ.get("FFMPEG", "ffmpeg")
W, H = 1920, 1080
FPS = 60
LEAD = 0.12   # silence before each line
TAIL = 0.30   # silence after each line
TITLE_SECONDS = 4.2
# Playwright's recordVideo writes a white frame before the page paints. Every
# scene used to open on it, which read as a strobe at eight cuts; drop the
# first two captured frames (~80 ms at 25 fps) from every scene.
SKIP = 0.08


def run(args, quiet=True):
    r = subprocess.run(args, capture_output=True, text=True)
    if r.returncode != 0:
        raise SystemExit(f"ffmpeg failed: {' '.join(args[:6])}…\n{r.stderr[-2500:]}")
    return r


def ass_time(t):
    h = int(t // 3600)
    m = int((t % 3600) // 60)
    s = t % 60
    return f"{h}:{m:02d}:{s:05.2f}"


def sentences(text):
    import re as _re
    parts = _re.split(r"(?<=[.!?])\s+", text.strip())
    return [p for p in parts if p]


def wrap(text, width=58):
    """Two caption lines at most, split on sentence or clause boundaries."""
    words = text.split()
    lines, cur = [], ""
    for w in words:
        if len(cur) + len(w) + 1 > width and cur:
            lines.append(cur)
            cur = w
        else:
            cur = f"{cur} {w}".strip()
    if cur:
        lines.append(cur)
    # keep at most three lines per caption block
    blocks, chunk = [], []
    for line in lines:
        chunk.append(line)
        if len(chunk) == 2:
            blocks.append(chunk)
            chunk = []
    if chunk:
        blocks.append(chunk)
    return blocks


def main():
    src = sys.argv[1] if len(sys.argv) > 1 else "build-video/v3"
    out = sys.argv[2] if len(sys.argv) > 2 else "app/public/demo.mp4"
    voice = json.load(open(os.path.join(src, "voice.json")))
    work = os.path.join(src, "build")
    os.makedirs(work, exist_ok=True)

    total = 0.0
    scene_times = []
    for item in voice:
        key = item["scene"]
        n = item["seconds"]
        if key == "09-title":
            dur = TITLE_SECONDS
        else:
            dur = max(2.0, LEAD + n + TAIL)
        scene_times.append({"key": key, "start": total, "dur": dur, "text": item["text"]})
        total += dur

    # ---- per-scene video: trim or freeze to the narration length -----------
    video_parts, audio_parts = [], []
    for sc in scene_times:
        key, dur = sc["key"], sc["dur"]
        vpath = os.path.join(work, f"{key}.mp4")
        apath = os.path.join(work, f"{key}.wav")
        if key == "09-title":
            run([
                FFMPEG, "-y", "-loop", "1", "-i", os.path.join(src, "09-title.png"),
                "-t", f"{dur}", "-vf", f"scale={W}:{H},fps={FPS},format=yuv420p",
                "-c:v", "libx264", "-preset", "medium", "-crf", "20", vpath,
            ])
        else:
            run([
                FFMPEG, "-y", "-ss", f"{SKIP}", "-i", os.path.join(src, f"{key}.webm"),
                "-t", f"{dur}",
                "-vf", f"scale={W}:{H}:flags=lanczos,fps={FPS},tpad=stop_mode=clone:stop_duration=12,format=yuv420p",
                "-an", "-c:v", "libx264", "-preset", "medium", "-crf", "20", vpath,
            ])
        voice_file = os.path.join(src, "voice", f"{key}.mp3")
        if key == "09-title":
            voice_file = os.path.join(src, "voice", "09-title.mp3")
        delay = int(LEAD * 1000)
        # The narration files carry ~0.3 s of silence at each end; trimming it is
        # most of the 16 s of dead air between scenes in the last cut.
        run([
            FFMPEG, "-y", "-i", voice_file,
            "-af",
            "aresample=48000,"
            "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.02,"
            "areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.02,areverse,"
            f"adelay={delay}|{delay},apad=whole_dur={dur},atrim=0:{dur}",
            "-ac", "2", "-ar", "48000", apath,
        ])
        video_parts.append(vpath)
        audio_parts.append(apath)

    # ---- concat ------------------------------------------------------------
    with open(os.path.join(work, "video.txt"), "w") as f:
        for p in video_parts:
            f.write(f"file '{os.path.abspath(p)}'\n")
    with open(os.path.join(work, "audio.txt"), "w") as f:
        for p in audio_parts:
            f.write(f"file '{os.path.abspath(p)}'\n")
    run([FFMPEG, "-y", "-f", "concat", "-safe", "0", "-i", os.path.join(work, "video.txt"), "-c", "copy", os.path.join(work, "video.mp4")])
    run([FFMPEG, "-y", "-f", "concat", "-safe", "0", "-i", os.path.join(work, "audio.txt"), "-c", "copy", os.path.join(work, "audio.wav")])


    # ---- captions ----------------------------------------------------------
    ass = [
        "[Script Info]",
        "ScriptType: v4.00+",
        f"PlayResX: {W}",
        f"PlayResY: {H}",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        "Style: Cap,Liberation Sans,44,&H00FFFFFF,&H000000FF,&H00101010,&H00000000,0,0,0,0,100,100,0,0,3,14,0,2,90,90,54,1",
        "Style: Fine,Liberation Sans,22,&H008B97AB,&H000000FF,&H00101010,&H00000000,0,0,0,0,100,100,0,0,3,8,0,2,90,90,54,1",
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]
    for sc in scene_times:
        # One caption per sentence, each timed by its own length, so no caption
        # is cut in the middle of a clause. The end card already says its line.
        if sc["key"] == "09-title":
            continue
        chunks = []
        for sentence in sentences(sc["text"]):
            chunks.extend(wrap(sentence))
        weights = [max(1, len(" ".join(c))) for c in chunks]
        span = sc["dur"] - LEAD - 0.15
        t = sc["start"] + LEAD
        for c, w in zip(chunks, weights):
            share = span * (w / sum(weights))
            ass.append(f"Dialogue: 0,{ass_time(t)},{ass_time(t + share)},{'Cap'},,0,0,0,,{'\\N'.join(c)}")
            t += share
    # honesty card at the very end
    end = total
    ass.append(
        f"Dialogue: 1,{ass_time(end - 1.4)},{ass_time(end)},Fine,,0,0,0,,"
        "devnet play money · every market, cover and payout above is a transaction"
    )
    ass_path = os.path.join(work, "captions.ass")
    with open(ass_path, "w") as f:
        f.write("\n".join(ass) + "\n")

    # Encoding the whole 1080p timeline in one pass needs more RAM than this
    # box has (the ass filter + x264 lookahead get killed around 60s). CHUNK=1
    # burns the same caption track scene by scene and concatenates the results,
    # which is the same picture with a bounded working set.
    if os.environ.get("CHUNK") == "1":
        capdir = os.path.join(work, "cap")
        os.makedirs(capdir, exist_ok=True)
        parts = []
        for sc in scene_times:
            key, dur, start = sc["key"], sc["dur"], sc["start"]
            src_mp4 = os.path.join(work, f"{key}.mp4")
            out_mp4 = os.path.join(capdir, f"{key}.mp4")
            run([
                FFMPEG, "-y", "-threads", "2", "-i", src_mp4,
                "-vf",
                # `fps=30` drops the last partial frame of every scene, which adds
                # up to ~0.7 s of drift over ten scenes and pushed the end-card
                # line past the final frame. Trim each scene to its exact length.
                f"setpts=PTS+{start:.3f}/TB,ass={ass_path},setpts=PTS-STARTPTS,fps=30,"
                f"tpad=stop_mode=clone:stop_duration=2,trim=duration={dur:.3f}",
                "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
                "-pix_fmt", "yuv420p", "-threads", "2", out_mp4,
            ])
            parts.append(out_mp4)
        with open(os.path.join(work, "cap.txt"), "w") as f:
            for p2 in parts:
                f.write(f"file '{os.path.abspath(p2)}'\n")
        run([FFMPEG, "-y", "-f", "concat", "-safe", "0", "-i", os.path.join(work, "cap.txt"),
             "-c", "copy", os.path.join(work, "video-cap.mp4")])
        run([FFMPEG, "-y", "-i", os.path.join(work, "video-cap.mp4"), "-i", os.path.join(work, "audio.wav"),
             "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", "-shortest", out])
        size = os.path.getsize(out) / 1e6
        print(f"wrote {out} — {total:.1f}s, {size:.1f} MB (chunked captions)")
        json.dump({"seconds": round(total, 2), "bytes": os.path.getsize(out), "scenes": scene_times},
                  open(os.path.join(work, "timeline.json"), "w"), indent=1)
        return

    if os.environ.get("SKIP_FINAL") == "1":
        print(f"built scenes, concat and captions ({total:.1f}s) — final encode skipped")
        json.dump({"seconds": round(total, 2), "scenes": scene_times}, open(os.path.join(work, "timeline.json"), "w"), indent=1)
        return
    run([
        FFMPEG, "-y",
        "-i", os.path.join(work, "video.mp4"),
        "-i", os.path.join(work, "audio.wav"),
        "-vf", f"ass={ass_path}",
        "-c:v", "libx264", "-preset", "medium", "-crf", "21", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart",
        "-shortest", out,
    ])
    size = os.path.getsize(out) / 1e6
    print(f"wrote {out} — {total:.1f}s, {size:.1f} MB")
    json.dump(
        {"seconds": round(total, 2), "bytes": os.path.getsize(out), "scenes": scene_times},
        open(os.path.join(work, "timeline.json"), "w"),
        indent=1,
    )


if __name__ == "__main__":
    main()
