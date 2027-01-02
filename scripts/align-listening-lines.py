#!/usr/bin/env python3
"""Rebuilds data/book/listening.timings.json: when each line of the listening transcripts is said.

Whisper hears every track with two local models (word times). What it heard is matched, in kana,
with the printed transcript; speech the book does not print (announcer, question numbers) is
skipped. Whisper's word times are off by up to a second, so each line is then put on the pauses
of the sound itself. js/dictation.js reads the result.

Needs node, an NVIDIA GPU, and faster-whisper with both models already on this PC.
Usage: python scripts/align-listening-lines.py <audio folder>
  The folder holds the CDs ("N2 Somatome CD1/02.mp3") or the release files ("lesson-cd1-02.mp3").
scripts/build-listening-timings.mjs downloads the release files and runs this.
What was heard (about 15 minutes) is kept in .cache/listening-words/; placing the lines again takes one.
Delete that folder when the audio of a track changes.
"""
import importlib.util
import json
import math
import os
import re
import subprocess
import sys
import unicodedata
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / 'data/book/listening.timings.json'
CACHE = ROOT / '.cache/listening-words'
MODELS = ('large-v3', 'medium')
SAMPLE_RATE = 16000
MIN_COVERAGE = 0.5         # share of a line's sounds that must have been heard
MIN_PAUSE = 12             # a pause between two lines, in 10 ms frames
REACH = 1.6                # how far a pause may be from the word times, in seconds
LEAD = 0.45                # Whisper starts a line this much early and ends it this much late
SKIP_COST = 0.8            # a line that fits its pauses worse than this waits for the next limit
LIMITS = (32, 26, 21, 17, 14)  # dB below the voice that count as silence; later ones for noisy tracks
# Single words that neither model hears in the whole track, placed (in seconds) after hearing each
# stretch of sound on its own.
BY_HAND = {
    ('cd1/02.mp3', 'まち マッチ'): (7.8, 16.2),
    ('cd1/12.mp3', 'じゅうしょう'): (39.6, 40.4),
    ('cd1/61.mp3', '1 1{時|じ}ごろ'): (92.3, 94.4),
}

EXPORT = r"""
import { readFileSync } from 'node:fs';
import { dictationTurns, lineHash } from './js/dictation.js';
import { listeningBlocks } from './js/book-layout.js';
const out = {};
for (const [id, content] of Object.entries(JSON.parse(readFileSync('data/book/listening.json', 'utf8')))) {
  for (const { track, transcript } of listeningBlocks(id, content)) {
    const lines = dictationTurns(transcript).flatMap((turn) => turn.parts.map((part) => part.text));
    if (track?.src && lines.length) out[track.src] = { h: lineHash(lines.join('\n')), lines };
  }
}
console.log(JSON.stringify(out));
"""


def transcripts():
    run = subprocess.run(['node', '--no-warnings', '--input-type=module', '-e', EXPORT], cwd=ROOT, stdout=subprocess.PIPE, encoding='utf-8', check=True)
    return json.loads(run.stdout)


def audio_file(folder, src):
    disc, number = src.split('/')
    for path in (folder / f'N2 Somatome {disc.upper()}' / number, folder / f'lesson-{disc}-{number}'):
        if path.exists():
            return str(path)
    raise SystemExit(f'No audio for {src} in {folder}')


# --- what was heard ---

def whisper():
    """faster-whisper, with the CUDA libraries that come with torch."""
    libraries = str(Path(importlib.util.find_spec('torch').origin).parent / 'lib')
    os.add_dll_directory(libraries)
    os.environ['PATH'] = libraries + os.pathsep + os.environ['PATH']
    import faster_whisper
    return faster_whisper


def hear(name, folder, sources):
    """{track: [[start, end, word], ...]} from one model; tracks heard before come from the cache."""
    cache = CACHE / f'{name}.json'
    heard = json.loads(cache.read_text('utf-8')) if cache.exists() else {}
    missing = [src for src in sources if src not in heard]
    if missing:
        model = whisper().WhisperModel(name, device='cuda', compute_type='int8_float16', local_files_only=True)
        for src in missing:
            segments, _ = model.transcribe(audio_file(folder, src), language='ja', word_timestamps=True,
                                           condition_on_previous_text=False, hallucination_silence_threshold=4)
            heard[src] = [[round(word.start, 2), round(word.end, 2), word.word] for segment in segments for word in segment.words]
            print(name, src, flush=True)
        CACHE.mkdir(parents=True, exist_ok=True)
        cache.write_text(json.dumps(heard, ensure_ascii=False), 'utf-8')
    return heard


# --- one spelling for one sound ---

READINGS = {key: value.split('|')[0] for key, value in json.loads((ROOT / 'data/jp-readings.json').read_text('utf-8'))['words'].items()}
LONGEST = max(map(len, READINGS))
VOWEL = {kana: vowel for vowel, row in {
    'あ': 'あかさたなはまやらわがざだばぱゃゎぁ', 'い': 'いきしちにひみりぎじぢびぴぃ', 'う': 'うくすつぬふむゆるぐずづぶぷゅぅゔ',
    'え': 'えけせてねへめれげぜでべぺぇ', 'お': 'おこそとのほもよろをごぞどぼぽょぉ',
}.items() for kana in row}
SAME_SOUND = str.maketrans('はへをづぢゔっ', 'わえおずじぶつ')


def hiragana(text):
    return ''.join(chr(ord(char) - 0x60) if 'ァ' <= char <= 'ヶ' else char for char in unicodedata.normalize('NFKC', text))


def sounds(text):
    """[(sound, position in text)]: kanji read with the book's own dictionary, long vowels and particles folded."""
    text, out, at, before = hiragana(text), [], 0, ''
    while at < len(text):
        size = 0
        if re.match(r'[\u4e00-\u9fff々0-9]', text[at]):
            size = next((n for n in range(min(LONGEST, len(text) - at), 0, -1) if text[at:at + n] in READINGS), 0)
        for char in hiragana(READINGS[text[at:at + size]]) if size else text[at]:
            if not (char.isalnum() or char == 'ー'):
                continue
            vowel = VOWEL.get(before)
            long = char == 'ー' or (char == 'う' and vowel == 'お') or (char == 'い' and vowel == 'え')
            sound = (vowel or '') if long else char.translate(SAME_SOUND)
            if sound:
                out.append((sound, at))
            before = before if char == 'ー' else char
        at += size or 1
    return out


def heard_sounds(words):
    """[(sound, start, end)]: every word's time shared among its sounds."""
    owner = [index for index, (_, _, word) in enumerate(words) for _ in hiragana(word)]
    of_word = {}
    for sound, at in sounds(''.join(word for _, _, word in words)):
        of_word.setdefault(owner[at], []).append(sound)
    out = []
    for index, own in sorted(of_word.items()):
        start, end, _ = words[index]
        step = (end - start) / len(own)
        out += [(sound, start + step * n, start + step * (n + 1)) for n, sound in enumerate(own)]
    return out


# --- the printed lines on the heard words ---

def match(printed, line_ends, heard):
    """{printed index: heard index} of the best alignment. Skipping what was heard is cheap between lines, dear inside one."""
    codes, size = np.array([ord(char) for char in heard]), len(heard)
    score, step, place = np.zeros(size + 1), np.zeros((len(printed) + 1, size + 1), np.int32), np.arange(size + 1)
    for row, char in enumerate(printed, 1):
        pair = np.full(size + 1, -np.inf)
        pair[1:] = score[:-1] + np.where(codes == ord(char), 2, -1.5)
        here = np.maximum(pair, score - 1)
        step[row] = np.where(pair >= score - 1, -1, -2)
        open_cost, each = (1, .004) if row in line_ends else (4, .05)
        ahead = here + each * place
        best = np.maximum.accumulate(ahead)
        origin = np.maximum.accumulate(np.where(ahead >= best, place, 0))
        skip = np.full(size + 1, -np.inf)
        skip[1:] = best[:-1] - open_cost - each * place[1:]
        taken = skip > here
        step[row][1:][taken[1:]] = origin[:-1][taken[1:]]
        score = np.where(taken, skip, here)
    pairs, row, at = {}, len(printed), int(np.argmax(score))
    while row > 0:
        move = step[row, at]
        if move >= 0:
            at = int(move)
            continue
        if move == -1:
            at -= 1
            pairs[row - 1] = at
        row -= 1
    return pairs


def word_times(lines, words):
    """For each line (start, end, number of sounds) from the words, or None when too little of it was heard."""
    printed, spans = [], []
    for line in lines:
        own = [sound for sound, _ in sounds(re.sub(r'\{[^{}|]+\|([^{}|]+)\}', r'\1', line))]
        spans.append((len(printed), len(printed) + len(own)))
        printed += own
    heard = heard_sounds(words)
    pairs = match(printed, {end for _, end in spans}, [sound for sound, _, _ in heard]) if printed and heard else {}
    out = []
    for first, last in spans:
        hits = [pairs[at] for at in range(first, last) if at in pairs and heard[pairs[at]][0] == printed[at]]
        out.append((heard[hits[0]][1], heard[hits[-1]][2], last - first) if hits and len(hits) >= MIN_COVERAGE * (last - first) else None)
    return out


def agreed(found):
    """Both models' times for one line: ((earliest, latest start), (earliest, latest end), sounds)."""
    found = [times for times in found if times]
    if not found:
        return None
    starts, ends, sizes = zip(*found)
    return (min(starts), max(starts)), (min(ends), max(ends)), sizes[0]


# --- the lines on the pauses of the sound ---

def loudness(path):
    """The level of every 10 ms, in dB."""
    wave = whisper().decode_audio(path, sampling_rate=SAMPLE_RATE)
    frame = SAMPLE_RATE // 100
    frames = wave[:len(wave) // frame * frame].reshape(-1, frame)
    return 20 * np.log10(np.convolve(np.sqrt((frames ** 2).mean(1) + 1e-12), np.ones(3) / 3, 'same'))


def voiced_runs(level, limit):
    """[(start, end)] in seconds: the sound between pauses."""
    loud = level > max(-45, np.percentile(level[level > -50], 95) - limit)
    edges = np.flatnonzero(np.diff(np.concatenate([[False], loud, [False]])))
    runs = []
    for start, end in edges.reshape(-1, 2).tolist():
        if runs and start - runs[-1][1] < MIN_PAUSE:
            runs[-1][1] = end
        else:
            runs.append([start, end])
    return [(start / 100, end / 100) for start, end in runs if end - start >= 4]


def outside(value, low, high):
    return max(low - value, value - high, 0)


def choices(times, runs, pauses, pace):
    """[(first run, last run, cost)]: near the word times, as long as the text needs, with a pause on both sides."""
    (first_start, last_start), (first_end, last_end), size = times
    out = []
    for first, (start, _) in enumerate(runs):
        start_off = outside(start, first_start - .05, last_start + LEAD)
        if start_off > REACH:
            continue
        voiced = 0
        for last in range(first, len(runs)):
            end = runs[last][1]
            voiced += end - runs[last][0]
            end_off = outside(end, first_end - LEAD, last_end + .05)
            if end > last_end + REACH:
                break
            if end_off <= REACH:
                length = abs(math.log(max(.05, voiced) / max(.15, size * pace)))
                quiet = min(pauses[first], .6) + min(pauses[last + 1], .6)
                out.append((first, last, 1.2 * (start_off + end_off) + .8 * length - .5 * quiet))
    return out


def chain(options):
    """One choice per line, or None, in order and without overlap, at the lowest total cost."""
    best = [(0.0, -1, ())]
    for own in options:
        step = [(cost + SKIP_COST, last, picks + (None,)) for cost, last, picks in best]
        for first, last, cost in own:
            before = min((state for state in best if state[1] < first), key=lambda state: state[0], default=None)
            if before:
                step.append((before[0] + cost, last, before[2] + ((first, last),)))
        cheapest = {}
        for state in sorted(step, key=lambda state: state[0]):
            cheapest.setdefault(state[1], state)
        best = list(cheapest.values())
    return min(best, key=lambda state: state[0])[2]


def room(spans, index, duration):
    """The free stretch between a line's placed neighbours."""
    return (max((span[1] for span in spans[:index] if span), default=0),
            min((span[0] for span in spans[index + 1:] if span), default=duration))


def place(times, level):
    """(start, end) in seconds for every line of one track."""
    duration = len(level) / 100
    pace = .9 * np.median([(own[1][1] - own[0][0]) / own[2] for own in times if own and own[2] >= 8] or [.15])
    spans = [None] * len(times)
    for limit in LIMITS:
        runs = voiced_runs(level, limit)
        pauses = np.diff([0] + [edge for run in runs for edge in run] + [duration])[::2]
        picks = chain([choices(own, runs, pauses, pace) if own else [] for own in times])
        for index, pick in enumerate(picks):
            low, high = room(spans, index, duration)
            if pick and not spans[index] and runs[pick[0]][0] >= low - .06 and runs[pick[1]][1] <= high + .06:
                spans[index] = (max(low, runs[pick[0]][0]), min(high, runs[pick[1]][1]))
        if all(spans):
            return spans
    for index, own in enumerate(times):
        if not spans[index]:
            # No pause around it: the words themselves. Not heard at all: between its neighbours.
            low, high = room(spans, index, duration)
            start, end = (max(low, own[0][1]), min(high, own[1][1])) if own else (low, high)
            spans[index] = (start, end) if end > start else (low, high)
    return spans


def main():
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    folder, book = Path(sys.argv[1]), transcripts()
    heard = [hear(name, folder, book) for name in MODELS]
    tracks = {}
    for src in sorted(book):
        lines = book[src]['lines']
        times = [agreed(own) for own in zip(*(word_times(lines, words[src]) for words in heard))]
        level = loudness(audio_file(folder, src))
        spans = [BY_HAND.get((src, line), span) for line, span in zip(lines, place(times, level))]
        for line, own in zip(lines, times):
            if not own and sounds(line) and (src, line) not in BY_HAND:
                print(f'NOT HEARD, left between its neighbours: {src} {line}')
        tracks[src] = {'d': round(len(level) / 10), 'h': book[src]['h'], 't': [round(second * 10) for span in spans for second in span]}
    data = {'v': 2, 'unit': 'tenths of a second', 'how': 'scripts/align-listening-lines.py: start and end of every sentence', 'tracks': tracks}
    TARGET.write_text(json.dumps(data, separators=(',', ':')), 'utf-8')
    print(f"{len(tracks)} tracks, {sum(len(track['t']) // 2 for track in tracks.values())} lines -> {TARGET.relative_to(ROOT)} ({TARGET.stat().st_size} bytes)")


if __name__ == '__main__':
    main()
