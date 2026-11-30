#!/usr/bin/env python3
"""`editppt image generate|edit` through the ai-space picture route.

Changed for the editable-ppt app (see the app's AGENTS.md): upstream chose Codex
OAuth (~/.codex/auth.json) first and an OpenAI-compatible API key second. Both
are removed. The only backend is `space-image`: POST ${SPACE_API_URL}/api/model/image
with the app's SPACE_APP_TOKEN (ai-space docs/model.md#images). The Space picks the
picture model; no model is named here.

What the Space route does not offer, and what this backend does instead:
- no size or quality parameter: --size WxH is written into the prompt, and an
  answer whose aspect ratio is within 3% of the target is resized to exactly WxH.
  An edit without --size targets the first input's size the same way. A larger
  aspect mismatch is kept as drawn and reported on stderr and in the JSON line.
- no mask: --mask is refused (describe the region in the prompt instead).
- no transparent output: the skill's asset sheets use a chroma-key background
  already, so nothing depends on it.
- one picture per call: the first returned image is written to --out.
- inputs: at most 8 images, 5 MB each, 20 MB together; larger inputs are
  re-encoded (JPEG, then downscaled) before sending.
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import os
import sys
import time
from pathlib import Path
from typing import List, Optional, Tuple
from urllib import error, request

BACKEND_ID = "space-image"
DEFAULT_TIMEOUT = 600
MAX_TIMEOUT = 1800
MAX_INPUTS = 8
MAX_INPUT_BYTES = 5 * 1024 * 1024
MAX_TOTAL_BYTES = 20 * 1024 * 1024
ASPECT_TOLERANCE = 0.03
MAX_RESPONSE_BYTES = 96 * 1024 * 1024


def _die(message: str, code: int = 1) -> None:
    print(f"Error: {message}", file=sys.stderr)
    raise SystemExit(code)


def _warn(message: str) -> None:
    print(f"Warning: {message}", file=sys.stderr)


def _space() -> Tuple[str, str]:
    base = (os.environ.get("SPACE_API_URL") or "").strip().rstrip("/")
    token = (os.environ.get("SPACE_APP_TOKEN") or "").strip()
    if not base or not token:
        _die(
            "SPACE_API_URL and SPACE_APP_TOKEN are not set. This editppt draws pictures only "
            "through the ai-space picture route; run it inside an ai-space app or agent turn."
        )
    return base, token


def _read_prompt(prompt: Optional[str], prompt_file: Optional[str]) -> str:
    if prompt and prompt_file:
        _die("Use --prompt or --prompt-file, not both.")
    if prompt_file:
        if prompt_file == "-":
            return sys.stdin.read().strip()
        path = Path(prompt_file)
        if not path.exists():
            _die(f"Prompt file not found: {path}")
        return path.read_text(encoding="utf-8").strip()
    if prompt:
        return prompt.strip()
    _die("Missing prompt. Use --prompt or --prompt-file.")
    return ""


def _parse_size(size: str) -> Optional[Tuple[int, int]]:
    if not size or size == "auto":
        return None
    parts = size.lower().split("x")
    if len(parts) != 2 or not all(p.isdigit() and int(p) > 0 for p in parts):
        _die("size must be auto or WIDTHxHEIGHT, for example 1600x900.")
    return int(parts[0]), int(parts[1])


def _encode_input(path: Path, budget: int) -> Tuple[str, Tuple[int, int]]:
    """Base64 of one input, re-encoded when it is over the per-image or remaining budget."""
    from PIL import Image

    raw = path.read_bytes()
    with Image.open(io.BytesIO(raw)) as probe:
        size = probe.size
        fmt = (probe.format or "").upper()
    limit = min(MAX_INPUT_BYTES, budget)
    if len(raw) <= limit and fmt in {"PNG", "JPEG", "GIF", "WEBP"}:
        return base64.b64encode(raw).decode("ascii"), size
    with Image.open(io.BytesIO(raw)) as image:
        image = image.convert("RGB")
        scale = 1.0
        for _ in range(8):
            target = image if scale == 1.0 else image.resize((max(1, int(image.width * scale)), max(1, int(image.height * scale))))
            buf = io.BytesIO()
            target.save(buf, format="JPEG", quality=92)
            if buf.tell() <= limit:
                if scale != 1.0 or fmt != "JPEG":
                    _warn(f"{path} re-encoded as JPEG at {int(scale * 100)}% to fit the Space's 5 MB input limit")
                return base64.b64encode(buf.getvalue()).decode("ascii"), size
            scale *= 0.8
    _die(f"{path} is too large to send to the Space picture route even after downscaling")
    return "", size


def _post(payload: dict, timeout_s: int) -> dict:
    base, token = _space()
    data = json.dumps(payload).encode("utf-8")
    req = request.Request(
        f"{base}/api/model/image",
        data=data,
        method="POST",
        headers={"authorization": f"Bearer {token}", "content-type": "application/json", "accept": "application/json"},
    )
    try:
        with request.urlopen(req, timeout=timeout_s + 60) as resp:
            text = resp.read(MAX_RESPONSE_BYTES).decode("utf-8", errors="replace")
    except error.HTTPError as exc:
        detail = exc.read(8192).decode("utf-8", errors="replace")
        try:
            message = json.loads(detail).get("error") or detail
        except Exception:
            message = detail
        if exc.code == 502:
            _die(f"the Space could not draw this picture (HTTP 502): {str(message)[:600]}")
        if exc.code in (400, 501) and "runtime" in str(message).lower():
            _die(f"this Space has no picture model for the app (HTTP {exc.code}): {str(message)[:600]}. Set one in Settings → Models (tag image) or Settings → Gateway → Pictures.")
        _die(f"the Space picture route refused the request (HTTP {exc.code}): {str(message)[:600]}")
    except (error.URLError, TimeoutError, OSError) as exc:
        _die(f"the Space picture route did not answer: {getattr(exc, 'reason', exc)}")
    try:
        body = json.loads(text)
    except json.JSONDecodeError:
        _die(f"the Space picture route answered something that is not JSON: {text[:300]}")
    if not isinstance(body, dict) or not body.get("ok") or not body.get("images"):
        _die(f"the Space made no picture: {str(body.get('error') if isinstance(body, dict) else body)[:600]}")
    return body


def _write_output(b64: str, out: Path, target: Optional[Tuple[int, int]], force: bool) -> dict:
    from PIL import Image

    if out.exists() and not force:
        _die(f"Output already exists: {out} (use --force to overwrite)")
    out.parent.mkdir(parents=True, exist_ok=True)
    raw = base64.b64decode(b64)
    info = {"returned_size": None, "written_size": None, "resized": False, "aspect_mismatch": False}
    with Image.open(io.BytesIO(raw)) as image:
        image.load()
        info["returned_size"] = list(image.size)
        result = image
        if target:
            tw, th = target
            ratio = (image.width / image.height) / (tw / th)
            if abs(ratio - 1) <= ASPECT_TOLERANCE:
                if image.size != (tw, th):
                    result = image.resize((tw, th), Image.LANCZOS)
                    info["resized"] = True
            else:
                info["aspect_mismatch"] = True
                _warn(
                    f"the picture model returned {image.width}x{image.height}, aspect {image.width / image.height:.3f}, "
                    f"for a {tw}x{th} target (aspect {tw / th:.3f}); kept as drawn. The Space route has no size "
                    "control: place it by its own aspect ratio or crop it with Pillow before import."
                )
        suffix = out.suffix.lower()
        fmt = {".png": "PNG", ".jpg": "JPEG", ".jpeg": "JPEG", ".webp": "WEBP"}.get(suffix, "PNG")
        if fmt == "JPEG" and result.mode not in ("RGB", "L"):
            result = result.convert("RGB")
        result.save(out, format=fmt)
        info["written_size"] = list(result.size)
    return info


def _log_call(out: Path, entry: dict) -> None:
    """One line per picture call in the page directory's space_image_calls.jsonl, for the app's counts."""
    for d in [out.resolve().parent, *out.resolve().parents, Path.cwd()]:
        if (d / "page_request.json").is_file():
            try:
                with open(d / "space_image_calls.jsonl", "a", encoding="utf-8") as f:
                    f.write(json.dumps({"at": round(time.time(), 1), **entry}, ensure_ascii=False) + "\n")
            except OSError:
                pass
            return


def _run(args: argparse.Namespace, image_paths: List[Path]) -> None:
    prompt = _read_prompt(args.prompt, args.prompt_file)
    if getattr(args, "mask", None):
        _die("the Space picture route takes no mask. Describe the region to change in the prompt instead, and pass the image with --image.")
    if len(image_paths) > MAX_INPUTS:
        _die(f"at most {MAX_INPUTS} input images per call (got {len(image_paths)})")
    out = Path(args.out)
    if out.exists() and out.is_dir():
        out = out / "image_1.png"
    elif out.suffix == "":
        out = out.with_suffix(".png")
    target = _parse_size(args.size)
    images = []
    input_sizes = []
    budget = MAX_TOTAL_BYTES
    for path in image_paths:
        if not path.is_file():
            _die(f"Image file not found: {path}")
        data, size = _encode_input(path, budget)
        budget -= len(data) * 3 // 4
        images.append({"data": data})
        input_sizes.append(list(size))
    if target is None and input_sizes:
        target = (input_sizes[0][0], input_sizes[0][1])
    if target:
        prompt = f"{prompt}\n\nOutput size: {target[0]}x{target[1]} pixels (aspect ratio {target[0]}:{target[1]}); keep this exact aspect ratio."
    timeout = max(30, min(int(args.timeout or DEFAULT_TIMEOUT), MAX_TIMEOUT))
    payload = {"prompt": prompt, "tag": "image", "timeoutMs": timeout * 1000}
    if images:
        payload["images"] = images
    if args.model:
        _warn("--model is ignored: the Space chooses the picture model for this app")
    operation = "edit" if images else "generate"
    if args.dry_run:
        print(json.dumps({"backend": BACKEND_ID, "operation": operation, "out": str(out), "input_images": [str(p) for p in image_paths], "input_sizes": input_sizes, "target_size": list(target) if target else None}, indent=2))
        return
    print(f"Calling the Space picture route ({operation}) with {len(images)} input image(s).", file=sys.stderr)
    started = time.time()
    try:
        body = _post(payload, timeout)
    except SystemExit:
        _log_call(out, {"operation": operation, "ok": False, "seconds": round(time.time() - started, 1)})
        raise
    elapsed = time.time() - started
    _log_call(out, {"operation": operation, "ok": True, "seconds": round(elapsed, 1), "call_id": (body.get("call") or {}).get("id") if isinstance(body.get("call"), dict) else None})
    first = body["images"][0]
    if len(body["images"]) > 1:
        _warn(f"the Space returned {len(body['images'])} pictures; kept the first")
    info = _write_output(first.get("data", ""), out, target, args.force)
    call = body.get("call") if isinstance(body.get("call"), dict) else {}
    print(f"Wrote {out}")
    print(json.dumps({"backend": BACKEND_ID, "operation": operation, "out": str(out), "seconds": round(elapsed, 1), "call_id": call.get("id"), "input_sizes": input_sizes, **info}, ensure_ascii=False))


def _add_shared_args(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--prompt", help="Prompt text. Use this or --prompt-file.")
    parser.add_argument("--prompt-file", help="Read prompt text from a file, or '-' for stdin.")
    parser.add_argument("--out", default="output.png", help="Output file for the one picture.")
    parser.add_argument("--size", default="auto", help="Target WIDTHxHEIGHT (written into the prompt; near-matching answers are resized). Default: the first input's size for edit, none for generate.")
    parser.add_argument("--quality", default="auto", help="Accepted for compatibility; the Space route has no quality control.")
    parser.add_argument("--model", default=None, help="Ignored: the Space chooses the picture model.")
    parser.add_argument("--force", action="store_true", help="Overwrite an existing output file.")
    parser.add_argument("--dry-run", action="store_true", help="Show what would be sent without calling the Space.")
    parser.add_argument("--timeout", type=int, default=DEFAULT_TIMEOUT, help="Seconds the Space may take (at most 1800).")


def main() -> int:
    parser = argparse.ArgumentParser(
        prog="editppt image",
        description="Pictures for editppt runs, drawn by the ai-space picture route (backend space-image).",
    )
    sub = parser.add_subparsers(dest="command", required=True)
    gen = sub.add_parser("generate", help="Create a new picture from a prompt.")
    _add_shared_args(gen)
    edit = sub.add_parser("edit", help="Edit one or more input pictures (clean bases, asset sheets).")
    _add_shared_args(edit)
    edit.add_argument("--image", action="append", required=True, help="Input image path. Repeat for several (at most 8).")
    edit.add_argument("--mask", help="Not supported by the Space route; refused.")
    args = parser.parse_args()
    paths = [Path(p) for p in getattr(args, "image", None) or []]
    _run(args, paths)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
