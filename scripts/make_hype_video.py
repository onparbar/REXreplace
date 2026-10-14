#!/usr/bin/env python3
"""Build a beat-synced Vegas-club cut from the On Par karaoke promo footage."""

from __future__ import annotations

import argparse
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path


FPS = "24000/1001"
BEAT_SECONDS = 60.0 / 99.384
TRANSITION_SECONDS = 4.0 * 1001.0 / 24000.0
AUDIO_START_SECONDS = 40.403


@dataclass(frozen=True)
class Clip:
    start: float
    beats: int
    transition: str
    speed: float = 1.0
    zoomed: bool = True


# The first 31 beat counts define the visible interval before the next cut.
# The final beat count is the outro duration. Source ranges favor reactions,
# singers, pouring details, and the phone-light finale over setup footage.
CLIPS = [
    Clip(0.00, 3, "radial", 1.00, False),
    Clip(9.45, 2, "fadefast", 1.00, True),
    Clip(12.00, 2, "zoomin", 1.00, True),
    Clip(15.14, 2, "dissolve", 1.06, True),
    Clip(17.30, 2, "fadefast", 1.05, True),
    Clip(25.94, 2, "smoothleft", 1.08, True),
    Clip(29.61, 2, "fadefast", 1.05, True),
    Clip(34.37, 2, "dissolve", 1.08, True),
    Clip(37.996, 2, "zoomin", 1.08, True),
    Clip(45.21, 2, "fadefast", 1.04, True),
    Clip(49.38, 2, "dissolve", 1.05, True),
    Clip(54.76, 2, "smoothright", 1.08, True),
    Clip(57.72, 2, "fadefast", 1.06, True),
    Clip(62.48, 2, "pixelize", 1.10, True),
    Clip(64.36, 1, "fadewhite", 1.12, True),
    Clip(66.07, 1, "fadefast", 1.10, True),
    Clip(69.11, 1, "fadewhite", 1.12, True),
    Clip(72.82, 1, "fadefast", 1.10, True),
    Clip(73.99, 1, "zoomin", 1.08, True),
    Clip(78.79, 1, "smoothleft", 1.03, True),
    Clip(84.08, 2, "fadefast", 1.05, True),
    Clip(88.55, 2, "hblur", 1.04, True),
    Clip(93.22, 2, "dissolve", 1.07, True),
    Clip(98.56, 2, "circleopen", 1.06, True),
    Clip(103.31, 2, "fadefast", 1.08, True),
    Clip(107.56, 2, "smoothright", 1.06, True),
    Clip(113.07, 2, "dissolve", 1.10, True),
    Clip(119.70, 2, "zoomin", 1.08, True),
    Clip(121.08, 2, "fadefast", 1.10, True),
    Clip(125.58, 2, "fadewhite", 1.08, True),
    Clip(132.80, 3, "fadewhite", 1.06, True),
    Clip(138.75, 4, "fade", 1.00, True),
]


def timeline() -> tuple[list[float], list[float], float]:
    intervals = [clip.beats * BEAT_SECONDS for clip in CLIPS]
    output_durations = [
        interval + TRANSITION_SECONDS if index < len(CLIPS) - 1 else interval
        for index, interval in enumerate(intervals)
    ]
    cut_times: list[float] = []
    elapsed = 0.0
    for interval in intervals[:-1]:
        elapsed += interval
        cut_times.append(elapsed)
    return output_durations, cut_times, sum(intervals)


def enabled_between(times: list[float], before: float, after: float) -> str:
    return "+".join(
        f"between(t,{time - before:.4f},{time + after:.4f})" for time in times
    )


def build_filter_graph(width: int, height: int) -> tuple[str, float]:
    clip_durations, cut_times, total_duration = timeline()
    zoom_width = int(round(width * 1.10 / 2.0) * 2)
    zoom_height = int(round(height * 1.10 / 2.0) * 2)
    amplitude_x = max(4, int(width * 0.015))
    amplitude_y = max(3, int(height * 0.010))

    graph: list[str] = []
    split_outputs = "".join(f"[source{index}]" for index in range(len(CLIPS)))
    graph.append(f"[0:v]split={len(CLIPS)}{split_outputs}")

    for index, (clip, output_duration) in enumerate(zip(CLIPS, clip_durations)):
        source_duration = output_duration * clip.speed
        filters = [
            f"trim=start={clip.start:.4f}:duration={source_duration:.4f}",
            f"setpts=(PTS-STARTPTS)/{clip.speed:.5f}",
            f"fps={FPS}",
        ]
        if clip.zoomed:
            phase = index * 0.73
            filters.extend(
                [
                    f"scale={zoom_width}:{zoom_height}:flags=lanczos",
                    (
                        f"crop={width}:{height}:"
                        f"x='(iw-ow)/2+{amplitude_x}*sin(2*PI*t/{output_duration:.4f}+{phase:.3f})':"
                        f"y='(ih-oh)/2+{amplitude_y}*cos(2*PI*t/{output_duration:.4f}+{phase:.3f})'"
                    ),
                ]
            )
        else:
            filters.append(f"scale={width}:{height}:flags=lanczos")
        filters.extend(["setsar=1", "format=yuv420p"])
        graph.append(f"[source{index}]" + ",".join(filters) + f"[clip{index}]")

    cumulative_offset = 0.0
    current = "clip0"
    for index in range(len(CLIPS) - 1):
        cumulative_offset += CLIPS[index].beats * BEAT_SECONDS
        output = f"mix{index + 1}"
        graph.append(
            f"[{current}][clip{index + 1}]"
            f"xfade=transition={CLIPS[index].transition}:"
            f"duration={TRANSITION_SECONDS:.6f}:offset={cumulative_offset:.6f}"
            f"[{output}]"
        )
        current = output

    graph.append(
        f"[{current}]"
        "eq=contrast=1.10:brightness=-0.018:saturation=1.30:gamma=1.015,"
        "curves=preset=increase_contrast,"
        "colorbalance=rs=0.025:bs=0.055:rm=0.018:bm=0.040:rh=0.025:bh=0.025:pl=1,"
        "unsharp=5:5:0.45:5:5:0.0,"
        "vignette=PI/7"
        "[graded]"
    )
    graph.append("[graded]split=2[grade_base][glow_source]")
    graph.append(
        "[glow_source]gblur=sigma=12:steps=1,"
        "eq=brightness=0.025:saturation=1.35[glow]"
    )
    graph.append(
        "[grade_base][glow]blend=all_mode=screen:all_opacity=0.12[glowed]"
    )

    flash_indexes = [0, 2, 5, 7, 10, 13, 14, 16, 18, 19, 22, 26, 29, 30]
    shift_indexes = [2, 8, 13, 15, 17, 19, 23, 27, 30]
    flash_expression = enabled_between(
        [cut_times[index] for index in flash_indexes], before=0.018, after=0.105
    )
    shift_expression = enabled_between(
        [cut_times[index] for index in shift_indexes], before=0.010, after=0.165
    )
    graph.append(
        f"[glowed]exposure=exposure=1.10:black=0.012:enable='{flash_expression}',"
        f"rgbashift=rh=5:bh=-5:edge=wrap:enable='{shift_expression}'[effects]"
    )

    logo_duration = 1.95
    logo_start = total_duration - logo_duration
    logo_width = max(250, int(width * 0.27))
    graph.append(
        f"[1:v]scale={logo_width}:-1:flags=lanczos,format=rgba,"
        f"trim=duration={logo_duration:.4f},setpts=PTS-STARTPTS,"
        "fade=t=in:st=0:d=0.22:alpha=1,"
        f"fade=t=out:st={logo_duration - 0.55:.4f}:d=0.55:alpha=1,"
        f"setpts=PTS+{logo_start:.4f}/TB[logo]"
    )
    graph.append(
        f"[effects][logo]overlay=x=(W-w)/2:y=(H-h)/2:"
        f"eof_action=pass:shortest=0:enable='gte(t,{logo_start:.4f})',"
        f"fade=t=out:st={total_duration - 0.55:.4f}:d=0.55,"
        "format=yuv420p[vout]"
    )

    graph.append(
        f"[0:a]atrim=start={AUDIO_START_SECONDS:.4f}:duration={total_duration:.4f},"
        "asetpts=PTS-STARTPTS,"
        "highpass=f=35,"
        "equalizer=f=75:t=q:w=1:g=1.3,"
        "volume=-1.5dB,"
        "acompressor=threshold=0.28:ratio=2.4:attack=5:release=85:makeup=1.08,"
        "alimiter=limit=0.89:attack=5:release=50:level=false,"
        "afade=t=in:st=0:d=0.25,"
        f"afade=t=out:st={total_duration - 0.70:.4f}:d=0.70[aout]"
    )

    return ";".join(graph), total_duration


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--source",
        type=Path,
        default=Path.home() / "Downloads" / "Karaoke Party - Fuego (2).mp4",
    )
    parser.add_argument(
        "--logo", type=Path, default=Path("public/images/on-par-logo.png")
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("media/output/on-par-karaoke-vegas-hype.mp4"),
    )
    parser.add_argument(
        "--preview",
        action="store_true",
        help="Render a fast 960x540 review copy instead of the 1920x1080 master.",
    )
    args = parser.parse_args()

    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise SystemExit("ffmpeg is required but was not found in PATH")
    if not args.source.is_file():
        raise SystemExit(f"source video not found: {args.source}")
    if not args.logo.is_file():
        raise SystemExit(f"logo not found: {args.logo}")

    width, height = (960, 540) if args.preview else (1920, 1080)
    graph, total_duration = build_filter_graph(width, height)
    args.output.parent.mkdir(parents=True, exist_ok=True)

    command = [
        ffmpeg,
        "-hide_banner",
        "-y",
        "-i",
        str(args.source),
        "-loop",
        "1",
        "-framerate",
        FPS,
        "-i",
        str(args.logo),
        "-filter_complex",
        graph,
        "-map",
        "[vout]",
        "-map",
        "[aout]",
        "-t",
        f"{total_duration:.4f}",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast" if args.preview else "medium",
        "-crf",
        "21" if args.preview else "17",
        "-profile:v",
        "high",
        "-level:v",
        "4.1",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "256k" if args.preview else "320k",
        "-ar",
        "48000",
        "-movflags",
        "+faststart",
        str(args.output),
    ]

    print(
        f"Rendering {total_duration:.2f}s at {width}x{height} to {args.output}",
        flush=True,
    )
    subprocess.run(command, check=True)


if __name__ == "__main__":
    main()
