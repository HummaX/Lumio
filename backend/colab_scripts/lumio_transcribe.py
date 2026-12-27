#!/usr/bin/env python3
"""Standalone remote Google Colab GPU ASR Transcriber for Lumio.

Model: OpenAI Whisper Large V3 (openai/whisper-large-v3 via CTranslate2 faster-whisper)
Executed via: colab exec -s <session> -f backend/colab_scripts/lumio_transcribe.py
Reads job config from /content/lumio_job.json and emits LUMIO_EVENT:{...} progress lines.
100% private & uncensored: runs exclusively inside the ephemeral Colab GPU VM.
"""

import builtins
import ctypes
import gc
import glob
import importlib
import importlib.util
import inspect
import json
import os
from pathlib import Path
import re
import shutil
import site
import subprocess
import sys
import threading
import time
from typing import Any, Dict, List, Optional, Tuple


JOB_CONFIG_PATH = Path("/content/lumio_job.json")
WHISPER_MODEL_ID = "large-v3"
WHISPER_MODEL_REPO = "openai/whisper-large-v3"
WHISPER_ENGINE_LABEL = "Whisper Large V3 (EN Full-Audio + Breaths)"
SDH_BREATH_PROMPT = "(sighs) (whispers) (breathes)"

os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")
os.environ.setdefault("TQDM_DISABLE", "1")
os.environ.setdefault("HF_HUB_ENABLE_HF_TRANSFER", "1")

# Known Whisper hallucination phantom phrases on silent/ambient spans
PHANTOM_PATTERNS = [
    re.compile(r"^\s*(?:thank\s+you\s+for\s+watching|thanks\s+for\s+watching)[.!\s]*$", re.IGNORECASE),
    re.compile(r"^\s*(?:please\s+)?(?:like\s+and\s+)?subscribe[.!\s]*$", re.IGNORECASE),
    re.compile(r"^\s*subtitles?\s+by\b.*$", re.IGNORECASE),
    re.compile(r"^\s*(?:amara\.org|captioned\s+by|translated\s+by|www\.|https?://).*$", re.IGNORECASE),
    re.compile(r"^\s*[\[\(]\s*(?:blank[_\s]*audio|silence|no\s+audio)\s*[\]\)]\s*$", re.IGNORECASE),
    re.compile(r"^\s*\(sighs\)\s*\(whispers\)\s*\(breathes\)\s*$", re.IGNORECASE),
    re.compile(r"^\s*[♪♫🎵🎶\.\-_,!\?\s]+$"),
]


def emit(stage: str, percentage: float, **extra: Any) -> None:
    payload = {"stage": stage, "percentage": round(float(percentage), 1)}
    payload.update(extra)
    print("LUMIO_EVENT:" + json.dumps(payload, ensure_ascii=False), flush=True)


class StageHeartbeat:
    """Emits periodic LUMIO_EVENT heartbeats during installs/downloads/inference so colab exec never goes idle."""

    def __init__(self, stage: str, percentage: float, interval_sec: float = 12.0, **extra: Any) -> None:
        self._stage = stage
        self._percentage = float(percentage)
        self._interval = max(5.0, float(interval_sec))
        self._extra = extra
        self._stop = threading.Event()
        self._thread: Optional[threading.Thread] = None
        self._t0 = 0.0
        self._lock = threading.Lock()
        self._last_emit = 0.0

    def update(self, stage: str, percentage: float) -> None:
        now = time.monotonic()
        with self._lock:
            self._stage = stage
            self._percentage = float(percentage)
            self._last_emit = now
        emit(stage, percentage, **self._extra)

    def __enter__(self) -> "StageHeartbeat":
        self._t0 = time.monotonic()
        self._last_emit = self._t0
        emit(self._stage, self._percentage, **self._extra)
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()
        return self

    def _loop(self) -> None:
        while not self._stop.wait(self._interval):
            now = time.monotonic()
            with self._lock:
                if (now - self._last_emit) < (self._interval * 0.8):
                    continue
                stage = self._stage
                pct = self._percentage
                self._last_emit = now
            elapsed = int(round(now - self._t0))
            emit(f"{stage} ({elapsed}s)", pct, **self._extra)

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=1.0)


def run_pip(packages: List[str]) -> None:
    """Install Python packages into the active kernel interpreter using `uv` (10x faster), falling back to pip."""
    uv_bin = shutil.which("uv")
    if not uv_bin:
        try:
            subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "uv"])
            uv_bin = shutil.which("uv")
        except Exception:
            uv_bin = None

    if uv_bin:
        try:
            subprocess.check_call([uv_bin, "pip", "install", "--python", sys.executable, "--quiet", *packages])
            importlib.invalidate_caches()
            return
        except Exception:
            pass

    cmd = [sys.executable, "-m", "pip", "install", "-q", "--upgrade-strategy", "only-if-needed", *packages]
    subprocess.check_call(cmd)
    importlib.invalidate_caches()


def _sync_hf_transfer_env() -> None:
    """Prevent huggingface_hub from raising if hf_transfer is unavailable."""
    if importlib.util.find_spec("hf_transfer") is not None:
        os.environ["HF_HUB_ENABLE_HF_TRANSFER"] = "1"
    else:
        os.environ["HF_HUB_ENABLE_HF_TRANSFER"] = "0"


def detect_gpu_profile() -> Dict[str, Any]:
    """Detect assigned Colab GPU tier, VRAM, optimal compute type, and Whisper batch size."""
    import torch

    if not torch.cuda.is_available():
        return {
            "gpu_tier": "CPU",
            "gpu_name": "CPU",
            "vram_gb": 0.0,
            "compute_type": "int8",
            "batch_size": 4,
            "ampere_plus": False,
        }

    name = str(torch.cuda.get_device_name(0) or "GPU")
    props = torch.cuda.get_device_properties(0)
    vram_gb = round(props.total_memory / (1024 ** 3), 1)
    upper = name.upper()

    if "H100" in upper:
        tier = "H100"
    elif "RTX PRO 6000" in upper or "BLACKWELL" in upper or "G4" in upper:
        tier = "G4"
    elif "A100" in upper:
        tier = "A100"
    elif "L4" in upper:
        tier = "L4"
    elif "T4" in upper:
        tier = "T4"
    else:
        tier = name[:24]

    # bfloat16 on Ampere+ (H100/G4/A100/L4), strictly float16 on T4 (lacks native bf16)
    ampere_plus = tier in ("H100", "G4", "A100", "L4") or (props.major >= 8)
    compute_type = "float16"
    if ampere_plus:
        try:
            import ctranslate2  # type: ignore

            supported = set(ctranslate2.get_supported_compute_types("cuda"))
            if "bfloat16" in supported:
                compute_type = "bfloat16"
        except Exception:
            if torch.cuda.is_bf16_supported():
                compute_type = "bfloat16"

    if vram_gb >= 38.0 or tier in ("H100", "G4", "A100"):
        batch_size = 32
    elif tier == "L4" or vram_gb >= 20.0:
        batch_size = 24
    else:
        batch_size = 16

    return {
        "gpu_tier": tier,
        "gpu_name": name,
        "vram_gb": vram_gb,
        "compute_type": compute_type,
        "batch_size": batch_size,
        "ampere_plus": ampere_plus,
    }


def _resolve_ct2_compute_type(gpu: Dict[str, Any], device: str) -> str:
    """Verify final CTranslate2 compute_type once ctranslate2 is installed."""
    if device != "cuda":
        return "int8"
    desired = str(gpu.get("compute_type") or "float16")
    try:
        import ctranslate2  # type: ignore

        supported = set(ctranslate2.get_supported_compute_types("cuda"))
        if desired in supported:
            return desired
        if "bfloat16" in supported and gpu.get("ampere_plus"):
            return "bfloat16"
        if "float16" in supported:
            return "float16"
    except Exception:
        pass
    return "float16"


def _get_cache() -> Dict[str, Any]:
    cache = getattr(builtins, "_LUMIO_ASR_CACHE", None)
    if not isinstance(cache, dict):
        cache = {}
        setattr(builtins, "_LUMIO_ASR_CACHE", cache)
    return cache


def _evict_other_engines(keep_key: str) -> None:
    """Free GPU VRAM explicitly when switching model keys between consecutive batched jobs."""
    import torch

    cache = _get_cache()
    to_remove = [k for k in list(cache.keys()) if k != keep_key]
    if not to_remove:
        return
    for k in to_remove:
        obj = cache.pop(k, None)
        del obj
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()


def preload_nvidia_cuda_libs() -> None:
    """Preload cuBLAS / cuDNN 9 shared libraries via ctypes.CDLL so CTranslate2 finds them cleanly."""
    search_roots: List[str] = [
        "/usr/local/lib/python*/dist-packages/nvidia/cublas/lib/libcublas*.so*",
        "/usr/local/lib/python*/dist-packages/nvidia/cudnn/lib/libcudnn*.so*",
        "/usr/local/lib/python*/site-packages/nvidia/cublas/lib/libcublas*.so*",
        "/usr/local/lib/python*/site-packages/nvidia/cudnn/lib/libcudnn*.so*",
        "/usr/lib/x86_64-linux-gnu/libcudnn*.so*",
        "/usr/lib/x86_64-linux-gnu/libcublas*.so*",
    ]
    try:
        for sp in site.getsitepackages():
            search_roots.append(str(Path(sp) / "nvidia" / "cublas" / "lib" / "libcublas*.so*"))
            search_roots.append(str(Path(sp) / "nvidia" / "cudnn" / "lib" / "libcudnn*.so*"))
    except Exception:
        pass
    try:
        import torch

        torch_lib = Path(torch.__file__).resolve().parent / "lib"
        search_roots.append(str(torch_lib / "libcublas*.so*"))
        search_roots.append(str(torch_lib / "libcudnn*.so*"))
    except Exception:
        pass

    seen: set[str] = set()
    for pat in search_roots:
        for so_path in sorted(glob.glob(pat)):
            if so_path in seen:
                continue
            seen.add(so_path)
            try:
                ctypes.CDLL(so_path, mode=ctypes.RTLD_GLOBAL)
            except OSError:
                pass


def _is_cuda_lib_error(exc: BaseException) -> bool:
    msg = str(exc).lower()
    return any(tok in msg for tok in ("cublas", "cudnn", "libcudnn", "libcublas", "cuda", ".so"))


def group_words_into_cues(words: List[Dict[str, Any]], max_line_chars: int = 42, max_lines: int = 2) -> List[Dict[str, Any]]:
    """Group word timestamps into balanced, readable 2-line subtitle cues."""
    max_cue_chars = max_line_chars * max_lines
    cues: List[Dict[str, Any]] = []
    buf: List[Dict[str, Any]] = []

    def _flush() -> None:
        if not buf:
            return
        raw_words = [str(w.get("word") or w.get("text") or "").strip() for w in buf]
        raw_words = [w for w in raw_words if w]
        if not raw_words:
            buf.clear()
            return
        full_text = " ".join(raw_words)
        if len(full_text) <= max_line_chars:
            formatted = full_text
        else:
            mid = len(full_text) // 2
            split_idx = -1
            for delta in range(0, min(18, mid)):
                if mid + delta < len(full_text) and full_text[mid + delta] == " ":
                    split_idx = mid + delta
                    break
                if mid - delta > 0 and full_text[mid - delta] == " ":
                    split_idx = mid - delta
                    break
            formatted = (
                full_text[:split_idx].strip() + "\n" + full_text[split_idx + 1 :].strip()
                if split_idx > 0
                else full_text
            )
        start_s = float(buf[0].get("start", 0.0))
        end_s = max(start_s + 0.35, float(buf[-1].get("end", start_s + 1.0)))
        cues.append({"start": start_s, "end": end_s, "text": formatted})
        buf.clear()

    for w in words:
        token = str(w.get("word") or w.get("text") or "").strip()
        if not token:
            continue
        start_s = float(w.get("start", 0.0))
        end_s = float(w.get("end", start_s + 0.25))
        if buf:
            prev_end = float(buf[-1].get("end", start_s))
            cur_len = sum(len(str(x.get("word") or "")) + 1 for x in buf)
            cur_dur = end_s - float(buf[0].get("start", start_s))
            if (start_s - prev_end) >= 0.72 or (cur_len + len(token) > max_cue_chars) or cur_dur >= 6.0:
                _flush()
        buf.append({"word": token, "start": start_s, "end": end_s})
        if token.endswith((".", "!", "?")) and len(buf) >= 3:
            _flush()
    _flush()
    return cues


def clean_hallucinated_cues(cues: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Deterministic post-filter: strip Whisper phantoms and collapse runaway 5x+ hallucination loops."""
    cleaned: List[Dict[str, Any]] = []
    prev_norm = ""
    repeat_streak = 0

    for c in cues:
        text = str(c.get("text") or "").strip()
        if not text:
            continue
        if any(pat.match(text) for pat in PHANTOM_PATTERNS):
            continue

        # Collapse only runaway 5x+ intra-cue repeating hallucination loops (preserve natural 2x-4x speech)
        text = re.sub(
            r"(\b[\w']+(?:\s+[\w']+){0,4}\b)(?:[\s,!\.]+(?:\1)){4,}",
            r"\1, \1",
            text,
            flags=re.IGNORECASE,
        )
        text = re.sub(r"\s{2,}", " ", text).strip()
        if not text:
            continue

        norm = re.sub(r"[^a-z0-9]+", "", text.lower())
        if norm and norm == prev_norm:
            repeat_streak += 1
            if repeat_streak >= 4:
                continue
        else:
            repeat_streak = 0
            prev_norm = norm

        start_s = max(0.0, float(c.get("start", 0.0)))
        end_s = max(start_s + 0.25, float(c.get("end", start_s + 1.0)))
        cleaned.append({"start": round(start_s, 3), "end": round(end_s, 3), "text": text})
    return cleaned


def build_cues_from_segments(segments: List[Any]) -> List[Dict[str, Any]]:
    """Assemble cues in order from Whisper segments without ever dropping segments that lack word timestamps."""
    cues: List[Dict[str, Any]] = []
    pending_words: List[Dict[str, Any]] = []

    def _flush_words() -> None:
        if pending_words:
            cues.extend(group_words_into_cues(pending_words))
            pending_words.clear()

    for seg in segments:
        seg_words = getattr(seg, "words", None)
        extracted_words: List[Dict[str, Any]] = []
        if seg_words:
            for w in seg_words:
                wt = str(getattr(w, "word", "") or "").strip()
                if wt:
                    extracted_words.append(
                        {
                            "word": wt,
                            "start": float(getattr(w, "start", seg.start)),
                            "end": float(getattr(w, "end", seg.end)),
                        }
                    )
        if extracted_words:
            pending_words.extend(extracted_words)
        else:
            txt = str(getattr(seg, "text", "") or "").strip()
            if txt:
                _flush_words()
                cues.extend(_split_long_segment_into_cues(float(seg.start), float(seg.end), txt))

    _flush_words()
    return cues


def drop_dead_silence_cues(
    cues: List[Dict[str, Any]],
    waveform: Any,
    sample_rate: int = 16000,
    min_rms: float = 0.0005,
) -> List[Dict[str, Any]]:
    """Drop hallucinated cues emitted over truly dead digital silence while preserving even faint breaths."""
    if not cues or isinstance(waveform, (str, Path)):
        return cues
    try:
        import numpy as np  # type: ignore

        arr = np.asarray(waveform, dtype=np.float32)
        if arr.ndim != 1 or arr.size == 0:
            return cues
    except Exception:
        return cues

    kept: List[Dict[str, Any]] = []
    n_samples = int(arr.size)
    pad = int(0.15 * sample_rate)
    for c in cues:
        start_i = max(0, int(float(c.get("start", 0.0)) * sample_rate) - pad)
        end_i = min(n_samples, int(float(c.get("end", 0.0)) * sample_rate) + pad)
        if end_i <= start_i:
            kept.append(c)
            continue
        seg = arr[start_i:end_i]
        rms = float(np.sqrt(np.mean(seg * seg))) if seg.size > 0 else 0.0
        if rms < min_rms:
            continue
        kept.append(c)
    return kept


def _split_long_segment_into_cues(
    start_s: float,
    end_s: float,
    text: str,
    max_line_chars: int = 42,
    max_lines: int = 2,
) -> List[Dict[str, Any]]:
    """Split a long speech segment proportionally into clean, readable 2-line subtitle cues."""
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    if not cleaned:
        return []
    max_cue_chars = max_line_chars * max_lines
    dur = max(0.35, float(end_s) - float(start_s))
    words = cleaned.split(" ")
    if len(cleaned) <= max_cue_chars and dur <= 6.5:
        if len(cleaned) <= max_line_chars:
            return [{"start": start_s, "end": start_s + dur, "text": cleaned}]
        mid = len(cleaned) // 2
        split_idx = -1
        for delta in range(0, min(18, mid)):
            if mid + delta < len(cleaned) and cleaned[mid + delta] == " ":
                split_idx = mid + delta
                break
            if mid - delta > 0 and cleaned[mid - delta] == " ":
                split_idx = mid - delta
                break
        formatted = (
            cleaned[:split_idx].strip() + "\n" + cleaned[split_idx + 1 :].strip()
            if split_idx > 0
            else cleaned
        )
        return [{"start": start_s, "end": start_s + dur, "text": formatted}]

    groups: List[str] = []
    cur: List[str] = []
    for w in words:
        cand = " ".join([*cur, w])
        if cur and len(cand) > max_cue_chars:
            groups.append(" ".join(cur))
            cur = [w]
        else:
            cur.append(w)
            if w.endswith((".", "!", "?")) and len(" ".join(cur)) >= max_line_chars:
                groups.append(" ".join(cur))
                cur = []
    if cur:
        groups.append(" ".join(cur))

    total_chars = max(1, sum(len(g) for g in groups))
    out: List[Dict[str, Any]] = []
    cursor = start_s
    for g in groups:
        seg_dur = max(0.35, dur * (len(g) / float(total_chars)))
        seg_end = min(end_s, cursor + seg_dur)
        if seg_end <= cursor:
            seg_end = cursor + 0.35
        if len(g) > max_line_chars:
            mid = len(g) // 2
            split_idx = -1
            for delta in range(0, min(18, mid)):
                if mid + delta < len(g) and g[mid + delta] == " ":
                    split_idx = mid + delta
                    break
                if mid - delta > 0 and g[mid - delta] == " ":
                    split_idx = mid - delta
                    break
            formatted = g[:split_idx].strip() + "\n" + g[split_idx + 1 :].strip() if split_idx > 0 else g
        else:
            formatted = g
        out.append({"start": cursor, "end": seg_end, "text": formatted})
        cursor = seg_end
    return out


def _filter_supported_kwargs(fn: Any, kwargs: Dict[str, Any]) -> Dict[str, Any]:
    """Keep only keyword arguments accepted by `fn` so version differences never break transcription."""
    try:
        sig = inspect.signature(fn)
    except (TypeError, ValueError):
        return kwargs
    params = sig.parameters
    if any(p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values()):
        return kwargs
    return {k: v for k, v in kwargs.items() if k in params}


def _probe_audio_duration(audio_path: Path) -> float:
    try:
        import soundfile as sf  # type: ignore

        info = sf.info(str(audio_path))
        if info.samplerate > 0:
            return float(info.frames) / float(info.samplerate)
    except Exception:
        pass
    try:
        import av  # type: ignore

        with av.open(str(audio_path)) as container:
            if container.duration:
                return float(container.duration) / 1_000_000.0
    except Exception:
        pass
    return 0.0


def _decode_audio_to_16k_float32(audio_path: Path) -> Tuple[Any, float]:
    """Decode audio to a 1D float32 16 kHz numpy waveform, bypassing PyAV container open bugs."""
    import numpy as np  # type: ignore

    try:
        import soundfile as sf  # type: ignore

        data, sr = sf.read(str(audio_path), dtype="float32", always_2d=False)
        if getattr(data, "ndim", 1) > 1:
            data = data.mean(axis=1, dtype=np.float32)
        else:
            data = np.asarray(data, dtype=np.float32)
        if sr == 16000 and data.size > 0:
            return np.ascontiguousarray(data, dtype=np.float32), float(data.size) / 16000.0
    except Exception:
        pass

    # Reliable fallback: decode directly with ffmpeg to 16 kHz mono f32le PCM (zero PyAV dependency)
    ffmpeg_bin = shutil.which("ffmpeg")
    if ffmpeg_bin:
        try:
            proc = subprocess.run(
                [
                    ffmpeg_bin,
                    "-nostdin",
                    "-v",
                    "error",
                    "-i",
                    str(audio_path),
                    "-vn",
                    "-ac",
                    "1",
                    "-ar",
                    "16000",
                    "-f",
                    "f32le",
                    "pipe:1",
                ],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                check=True,
            )
            arr = np.frombuffer(proc.stdout, dtype=np.float32)
            if arr.size > 0:
                return np.ascontiguousarray(arr, dtype=np.float32), float(arr.size) / 16000.0
        except Exception:
            pass

    return str(audio_path), _probe_audio_duration(audio_path)


def _load_whisper_model(gpu: Dict[str, Any], force_install_cuda: bool = False) -> Tuple[Any, str]:
    import torch
    from faster_whisper import WhisperModel  # type: ignore

    device = "cuda" if torch.cuda.is_available() else "cpu"
    compute_type = _resolve_ct2_compute_type(gpu, device)
    cache = _get_cache()
    cache_key = f"whisper_large_v3_{device}_{compute_type}"

    if force_install_cuda:
        cache.pop(cache_key, None)
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
        with StageHeartbeat(
            "Installing CUDA/cuDNN 9 runtime libs (uv)...",
            28,
            gpu=gpu["gpu_tier"],
            engine=WHISPER_ENGINE_LABEL,
        ):
            run_pip(["nvidia-cublas-cu12", "nvidia-cudnn-cu12==9.*"])
        preload_nvidia_cuda_libs()

    _evict_other_engines(cache_key)
    if cache_key in cache:
        return cache[cache_key], compute_type

    _sync_hf_transfer_env()
    preload_nvidia_cuda_libs()
    with StageHeartbeat(
        f"Loading OpenAI Whisper Large V3 ({compute_type}, sequential high-recall)...",
        34,
        gpu=gpu["gpu_tier"],
        engine=WHISPER_ENGINE_LABEL,
    ):
        try:
            model = WhisperModel(WHISPER_MODEL_ID, device=device, compute_type=compute_type)
        except Exception as load_exc:
            if device == "cuda" and not force_install_cuda and _is_cuda_lib_error(load_exc):
                run_pip(["nvidia-cublas-cu12", "nvidia-cudnn-cu12==9.*"])
                preload_nvidia_cuda_libs()
            fallback_ct = "float16" if device == "cuda" else "int8"
            model = WhisperModel(WHISPER_MODEL_ID, device=device, compute_type=fallback_ct)
            compute_type = fallback_ct
            cache_key = f"whisper_large_v3_{device}_{compute_type}"
    cache[cache_key] = model
    return model, compute_type


def run_whisper_large_v3(
    audio_path: Path,
    gpu: Dict[str, Any],
) -> Tuple[List[Dict[str, Any]], str, str]:
    """English-only full-audio ASR via OpenAI Whisper Large V3 (VAD-free + SDH breath/whisper capture)."""
    try:
        import faster_whisper  # type: ignore  # noqa: F401
    except ImportError:
        with StageHeartbeat(
            "Installing OpenAI Whisper Large V3 runtime (uv)...",
            20,
            gpu=gpu["gpu_tier"],
            engine=WHISPER_ENGINE_LABEL,
        ):
            run_pip(["faster-whisper", "hf_transfer", "soundfile"])

    audio_input, total_dur = _decode_audio_to_16k_float32(audio_path)
    action_label = "Full-audio English & breath transcription"
    # Strictly lock to English transcription with VAD disabled so Silero VAD never strips soft breaths,
    # sighs, gasps, or faint whispers. Clearing suppress_tokens ([]) + priming with SDH_BREATH_PROMPT
    # unlocks Whisper Large V3's native parenthetical breath/whisper cues, while condition_on_previous_text=False
    # + drop_dead_silence_cues() + clean_hallucinated_cues() keep dead air free of phantom hallucinations.
    base_kwargs: Dict[str, Any] = {
        "language": "en",
        "task": "transcribe",
        "beam_size": 5,
        "best_of": 5,
        "patience": 1.0,
        "temperature": [0.0, 0.2, 0.4, 0.6, 0.8],
        "initial_prompt": SDH_BREATH_PROMPT,
        "vad_filter": False,
        "suppress_tokens": [],
        "word_timestamps": True,
        "condition_on_previous_text": False,
        "no_speech_threshold": 0.82,
        "compression_ratio_threshold": 2.8,
        "log_prob_threshold": -2.0,
        "repetition_penalty": 1.0,
        "no_repeat_ngram_size": 0,
    }

    def _execute(model: Any) -> Tuple[List[Any], Any]:
        segments_out: List[Any] = []
        with StageHeartbeat(
            f"{action_label} on {gpu['gpu_tier']} via {WHISPER_ENGINE_LABEL}",
            45,
            gpu=gpu["gpu_tier"],
            engine=WHISPER_ENGINE_LABEL,
        ) as hb:
            call_kwargs = _filter_supported_kwargs(model.transcribe, base_kwargs)
            segments_iter, info = model.transcribe(audio_input, **call_kwargs)

            info_dur = float(getattr(info, "duration", 0.0) or 0.0)
            dur_ref = info_dur if info_dur > 0 else total_dur
            last_report = time.monotonic()

            for seg in segments_iter:
                segments_out.append(seg)
                now = time.monotonic()
                if dur_ref > 0 and (now - last_report) >= 5.0:
                    ratio = min(1.0, max(0.0, float(getattr(seg, "end", 0.0) or 0.0) / dur_ref))
                    pct = 45.0 + ratio * 48.0
                    hb.update(
                        f"{action_label} on {gpu['gpu_tier']} via {WHISPER_ENGINE_LABEL} ({int(round(ratio * 100))}%)",
                        pct,
                    )
                    last_report = now

        return segments_out, info

    model, used_compute_type = _load_whisper_model(gpu, force_install_cuda=False)
    try:
        segments, info = _execute(model)
    except Exception as run_exc:
        if _is_cuda_lib_error(run_exc):
            # cuDNN 9 errors frequently fire on the first conv pass during transcribe() rather than model load
            model, used_compute_type = _load_whisper_model(gpu, force_install_cuda=True)
            segments, info = _execute(model)
        else:
            raise

    cues = build_cues_from_segments(segments)
    cues = drop_dead_silence_cues(cues, audio_input)
    return clean_hallucinated_cues(cues), "en", used_compute_type


def _fmt_ts_srt(sec: float) -> str:
    ms = max(0, int(round(sec * 1000)))
    h, rem = divmod(ms, 3_600_000)
    m, rem = divmod(rem, 60_000)
    s, ms_rem = divmod(rem, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms_rem:03d}"


def _fmt_ts_vtt(sec: float) -> str:
    ms = max(0, int(round(sec * 1000)))
    h, rem = divmod(ms, 3_600_000)
    m, rem = divmod(rem, 60_000)
    s, ms_rem = divmod(rem, 1000)
    return f"{h:02d}:{m:02d}:{s:02d}.{ms_rem:03d}"


def write_outputs_atomic(stem: Path, cues: List[Dict[str, Any]], meta: Dict[str, Any]) -> None:
    srt_lines: List[str] = []
    vtt_lines: List[str] = ["WEBVTT", ""]
    for idx, c in enumerate(cues, start=1):
        srt_lines.append(str(idx))
        srt_lines.append(f"{_fmt_ts_srt(c['start'])} --> {_fmt_ts_srt(c['end'])}")
        srt_lines.append(c["text"])
        srt_lines.append("")

        vtt_lines.append(f"{_fmt_ts_vtt(c['start'])} --> {_fmt_ts_vtt(c['end'])}")
        vtt_lines.append(c["text"])
        vtt_lines.append("")

    for suffix, content in (
        (".srt", "\n".join(srt_lines)),
        (".vtt", "\n".join(vtt_lines)),
        (".meta.json", json.dumps(meta, ensure_ascii=False, indent=2)),
    ):
        final_p = Path(f"{stem}{suffix}")
        tmp_p = Path(f"{stem}{suffix}.tmp")
        tmp_p.write_text(content, encoding="utf-8")
        os.replace(tmp_p, final_p)


def main() -> None:
    t0 = time.monotonic()
    cfg = json.loads(JOB_CONFIG_PATH.read_text(encoding="utf-8"))
    audio_path = Path(cfg["audio_path"])
    output_stem = Path(cfg["output_stem"])

    gpu = detect_gpu_profile()
    emit(
        f"Initialized {gpu['gpu_tier']} ({gpu['vram_gb']} GB, {gpu['compute_type']})",
        10,
        gpu=gpu["gpu_tier"],
        engine=WHISPER_ENGINE_LABEL,
    )

    cues, detected_lang, used_compute_type = run_whisper_large_v3(audio_path, gpu)

    emit("Finalizing SRT, VTT & transcript metadata...", 95, gpu=gpu["gpu_tier"], engine=WHISPER_ENGINE_LABEL)
    meta = {
        "gpu_tier": gpu["gpu_tier"],
        "gpu_name": gpu["gpu_name"],
        "vram_gb": gpu["vram_gb"],
        "compute_type": used_compute_type,
        "batch_size": 1,
        "engine": WHISPER_ENGINE_LABEL,
        "model": WHISPER_MODEL_REPO,
        "fallback_reason": "",
        "language": detected_lang,
        "task": "transcribe",
        "cue_count": len(cues),
        "elapsed_seconds": round(time.monotonic() - t0, 2),
    }
    write_outputs_atomic(output_stem, cues, meta)
    emit(
        f"Transcribed on {gpu['gpu_tier']} via {WHISPER_ENGINE_LABEL} ({len(cues)} cues)",
        100,
        gpu=gpu["gpu_tier"],
        engine=WHISPER_ENGINE_LABEL,
        cue_count=len(cues),
        language=detected_lang,
    )


if __name__ == "__main__":
    main()
