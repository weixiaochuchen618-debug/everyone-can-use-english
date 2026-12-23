#!/usr/bin/env python3
"""One-shot local Qwen3-TTS 0.6B CustomVoice worker for Enjoy.

Protocol: JSON lines on stdout (ASCII-escaped), logs on stderr.
  {"type":"status","phase":"loading"}
  {"type":"progress","chunk":1,"total":3}
  {"type":"result","outputPath":..., "samplingRate":24000, "durationMs":...,
   "sizeBytes":..., "chunks":3, "voice":"Vivian", "language":"Chinese",
   "characters":..., "segments":[{"text":...,"startTime":...,"endTime":...}],
   "sentences":["sentence 1","sentence 2"],"device":"cuda:0","dtype":"bfloat16"}
  {"type":"error","code":"...","message":"..."}

The process loads the model, synthesizes the text (multiple sentences packed
into context-sized chunks for natural prosody), writes a 24 kHz mono WAV and
exits. `sentences` is the sentence-split source text; the app aligns the
rendered audio to it for sentence-level timeline entries. It is spawned per
request by the Electron main process so no GPU memory is held when idle.
"""
import argparse
import json
import math
import os
import re
import sys
import time
import traceback

SAMPLE_RATE = 24000
SILENCE_SECONDS = 0.15
MAX_CN_CHUNK = 60
MAX_LATIN_CHUNK = 200

LANGUAGE_NAMES = {
    "zh-CN": "Chinese",
    "en-US": "English",
    "ja-JP": "Japanese",
    "ko-KR": "Korean",
}


def post(payload):
    # ensure_ascii keeps Windows console encodings from mangling JSON lines
    print(json.dumps(payload, ensure_ascii=True), flush=True)


def is_cjk(ch):
    code = ord(ch)
    return (
        0x3400 <= code <= 0x9FFF
        or 0xF900 <= code <= 0xFAFF
        or 0x3040 <= code <= 0x30FF
        or 0xAC00 <= code <= 0xD7AF
    )


def split_long_piece(piece, limit):
    piece = piece.strip()
    out = []
    while len(piece) > limit:
        window = piece[: limit + 1]
        cut = -1
        for sep in ("，", ",", "、", "：", ":", "；", ";", " "):
            idx = window.rfind(sep)
            if idx > cut:
                cut = idx
        if cut < int(limit * 0.35):
            cut = limit - 1
        part = piece[: cut + 1].strip()
        if part:
            out.append(part)
        piece = piece[cut + 1 :].strip()
    if piece:
        out.append(piece)
    return out


CJK_TERMINATORS = "。！？；…"
LATIN_TERMINATORS = ".!?"
# Closing quotes/brackets that stay attached to the sentence they end.
SENTENCE_TRAILERS = "”’\"'）)]】》」』〉〕］｝"
ABBREVIATIONS = {
    "mr",
    "mrs",
    "ms",
    "dr",
    "prof",
    "sr",
    "jr",
    "st",
    "vs",
    "etc",
    "fig",
    "inc",
    "ltd",
    "co",
    "dept",
    "approx",
    "vol",
    "pp",
    "al",
    "e.g",
    "i.e",
    "a.m",
    "p.m",
    "u.s",
    "u.k",
}


def _ends_with_abbreviation(prefix):
    match = re.search(r"([A-Za-z]+(?:\.[A-Za-z]+)*)$", prefix.rstrip())
    if not match:
        return False
    token = match.group(1)
    if token.lower() in ABBREVIATIONS:
        return True
    if "." in token:
        parts = token.split(".")
        if all(len(part) <= 2 for part in parts):
            return True
    # Single-letter initials such as "J. K. Rowling"
    return len(token) == 1


def split_sentences(text):
    """Split text into sentences, tolerating missing spaces after punctuation.

    Sources copied from web/e-books often contain "time.To me" or
    "hobby.It's" without a space; a plain period+space split would keep the
    whole paragraph as one sentence. Break after .!? when followed by
    whitespace/end or directly by an uppercase/CJK character, while keeping
    decimals ("3.14"), dotted acronyms ("U.S.") and common abbreviations
    ("Mr.", "e.g.", "etc.") inside the sentence.
    """
    sentences = []
    buf = []
    index = 0
    length = len(text)
    while index < length:
        ch = text[index]
        if ch == "\n":
            sentence = "".join(buf).strip()
            if sentence:
                sentences.append(sentence)
            buf = []
            index += 1
            continue
        buf.append(ch)
        if ch not in CJK_TERMINATORS and ch not in LATIN_TERMINATORS:
            index += 1
            continue
        prefix = "".join(buf[:-1])
        next_index = index + 1
        while (
            next_index < length
            and text[next_index] in CJK_TERMINATORS + LATIN_TERMINATORS
        ):
            buf.append(text[next_index])
            next_index += 1
        while next_index < length and text[next_index] in SENTENCE_TRAILERS:
            buf.append(text[next_index])
            next_index += 1
        boundary = True
        if ch in LATIN_TERMINATORS:
            following = text[next_index] if next_index < length else ""
            if following and not following.isspace():
                # No whitespace after .!? (e.g. "time.To"): only break when the
                # next character clearly starts a new sentence.
                boundary = is_cjk(following) or following.isupper()
            if boundary and ch == "." and _ends_with_abbreviation(prefix):
                boundary = False
        if boundary:
            sentence = "".join(buf).strip()
            if sentence:
                sentences.append(sentence)
            buf = []
        index = next_index
    tail = "".join(buf).strip()
    if tail:
        sentences.append(tail)
    return sentences


def split_text(text):
    """Split text into synthesis chunks sized for one Qwen3-TTS pass.

    Sentences are packed together up to the per-pass character budget so the
    model keeps multi-sentence context and natural prosody. Sentence-level
    timeline entries are produced afterwards by aligning the synthesized audio
    with `sentence_list()` (in the Electron main process).
    """
    text = re.sub(r"\s+", " ", str(text or "")).strip()
    if not text:
        return []
    raw = re.split(r"(?<=[。！？!?；;…\.])|\n+", text)
    pieces = []
    for part in raw:
        part = part.strip()
        if not part:
            continue
        cjk_count = sum(1 for ch in part if is_cjk(ch))
        limit = MAX_CN_CHUNK if cjk_count > len(part) * 0.2 else MAX_LATIN_CHUNK
        pieces.extend(split_long_piece(part, limit))

    chunks = []
    current = ""
    for piece in pieces:
        if not current:
            current = piece
            continue
        cjk_count = sum(1 for ch in current + piece if is_cjk(ch))
        limit = (
            MAX_CN_CHUNK if cjk_count > len(current + piece) * 0.2 else MAX_LATIN_CHUNK
        )
        if len(current) + len(piece) <= limit:
            current += piece
        else:
            chunks.append(current)
            current = piece
    if current:
        chunks.append(current)
    return chunks


def sentence_list(text):
    """Sentence list of the source text, used by the app for sentence alignment."""
    sentences = []
    for sentence in split_sentences(str(text or "")):
        cleaned = re.sub(r"\s+", " ", sentence).strip()
        if cleaned:
            sentences.append(cleaned)
    return sentences


def synthesize(args):
    import numpy as np
    import soundfile as sf
    import torch

    text_path = args.text_file
    if not os.path.exists(text_path):
        raise RuntimeError(f"text file not found: {text_path}")
    with open(text_path, "r", encoding="utf-8") as fh:
        text = fh.read().strip()
    if not text:
        raise ValueError("text is empty")

    model_dir = args.model_dir
    if not model_dir or not os.path.isdir(model_dir):
        raise RuntimeError(f"model directory not found: {model_dir}")

    from qwen_tts import Qwen3TTSModel

    post({"type": "status", "phase": "loading"})
    load_start = time.time()
    if torch.cuda.is_available():
        device_map = "cuda:0"
        dtype = torch.bfloat16
        device_label = "cuda:0"
    else:
        device_map = "cpu"
        dtype = torch.float32
        device_label = "cpu"
    model = Qwen3TTSModel.from_pretrained(
        model_dir, device_map=device_map, dtype=dtype
    )
    if torch.cuda.is_available():
        torch.cuda.synchronize()
    load_ms = int((time.time() - load_start) * 1000)

    language = LANGUAGE_NAMES.get(args.language, args.language or "Chinese")
    chunks = split_text(text)
    sentences = sentence_list(text)
    if not chunks:
        raise ValueError("no speakable text")
    total_chunks = len(chunks)
    silence_samples = int(round(SAMPLE_RATE * SILENCE_SECONDS))
    pieces = []
    segments = []
    cursor_samples = 0
    synth_start = time.time()

    for index, chunk in enumerate(chunks):
        post({"type": "progress", "chunk": index + 1, "total": total_chunks})
        wavs, sr = model.generate_custom_voice(
            text=chunk,
            language=language,
            speaker=args.voice,
        )
        if torch.cuda.is_available():
            torch.cuda.synchronize()
        if not wavs:
            raise RuntimeError("model returned no audio")
        audio = np.asarray(wavs[0], dtype=np.float32).reshape(-1)
        if int(sr) != SAMPLE_RATE:
            # Defensive: resample linearly only if the model returns another rate
            target = int(round(len(audio) * SAMPLE_RATE / float(sr)))
            src_idx = np.linspace(0, len(audio) - 1, num=target)
            audio = np.interp(src_idx, np.arange(len(audio)), audio).astype(np.float32)
        if len(audio) == 0:
            continue
        start_time = cursor_samples / SAMPLE_RATE
        pieces.append(audio)
        cursor_samples += len(audio)
        end_time = cursor_samples / SAMPLE_RATE
        segments.append(
            {
                "text": chunk,
                "startTime": round(start_time, 3),
                "endTime": round(end_time, 3),
            }
        )
        if index < total_chunks - 1:
            pieces.append(np.zeros(silence_samples, dtype=np.float32))
            cursor_samples += silence_samples

    if not pieces:
        raise RuntimeError("synthesized audio is empty")
    synth_ms = int((time.time() - synth_start) * 1000)
    full = np.concatenate(pieces).astype(np.float32)
    # Guard against clipping only when necessary
    peak = float(np.max(np.abs(full))) if len(full) else 0.0
    if peak > 0.98:
        full = full * (0.98 / peak)
    duration = len(full) / SAMPLE_RATE

    out_path = args.output
    parent = os.path.dirname(out_path)
    if parent:
        os.makedirs(parent, exist_ok=True)
    sf.write(out_path, full, SAMPLE_RATE, subtype="PCM_16")
    size = os.path.getsize(out_path)

    post(
        {
            "type": "result",
            "outputPath": out_path,
            "samplingRate": SAMPLE_RATE,
            "durationMs": int(round(duration * 1000)),
            "sizeBytes": size,
            "chunks": len(segments),
            "voice": args.voice,
            "language": language,
            "characters": len(text),
            "segments": segments,
            "sentences": sentences,
            "device": device_label,
            "dtype": str(dtype).replace("torch.", ""),
            "loadMs": load_ms,
            "synthMs": synth_ms,
        }
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--text-file", required=True)
    parser.add_argument("--voice", required=True)
    parser.add_argument("--language", default="zh-CN")
    parser.add_argument("--output", required=True)
    parser.add_argument("--model-dir", required=True)
    args = parser.parse_args()
    try:
        synthesize(args)
    except Exception as err:  # noqa: BLE001
        post(
            {
                "type": "error",
                "code": "QWEN3_SYNTH_FAILED",
                "message": f"{type(err).__name__}: {err}",
            }
        )
        traceback.print_exc(file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
