#!/usr/bin/env python3
"""Record the run-level image backend contract.

Changed for the editable-ppt app: the only backend is `space-image`, the ai-space
picture route behind `editppt image generate/edit`. The upstream contracts
(builtin-imagegen, editppt-image-cli with Codex OAuth / OpenAI-compatible API,
openai-compatible-api) are removed so no run can select them.
"""
import argparse
import json

from deck_run_state import load_deck, load_jobs, read_json, run_dir_from_target, save_deck, write_json

BACKEND_ID = "space-image"


def backend_contract():
    return {
        "backend_id": BACKEND_ID,
        "tool_name": "editppt image",
        "tool_call": "editppt image generate/edit",
        "fallback_command": None,
        "fallback_order": [],
        "fallback_policy": {"on": [], "missing_optional_parameters": False},
        "runtime_home": None,
        "model": None,
        "requires_openai_api_key": False,
        "mode_policy": "generate-or-edit-per-asset",
        "chroma_key_helper": "editppt image process-sheet",
        "input_context_policy": "pass edit targets and strict visual references via editppt image edit --image (at most 8, no mask)",
        "save_path_policy": "write outputs with an explicit --out inside the page dir, then editppt image import --backend space-image",
        "handoff_rule": (
            "call editppt image generate/edit serially; it draws through the ai-space picture route "
            "(POST /api/model/image with SPACE_APP_TOKEN). There is no other backend and no fallback: "
            "if the Space cannot draw, fail the page with the error it reported."
        ),
        "capability_limits": [
            "no size control: --size is a prompt hint; near-matching answers are resized, others are kept as drawn",
            "no mask parameter",
            "no transparent output: use the chroma-key asset sheet workflow",
            "one picture per call",
        ],
    }


def main():
    parser = argparse.ArgumentParser(description="Record the run-level image backend contract (space-image only).")
    parser.add_argument("run")
    parser.add_argument("--backend-id", default=BACKEND_ID, choices=[BACKEND_ID])
    args = parser.parse_args()

    run_dir = run_dir_from_target(args.run)
    deck = load_deck(run_dir)
    contract = backend_contract()
    deck["image_backend"] = contract
    save_deck(run_dir, deck)

    jobs = load_jobs(run_dir)
    for page in jobs.get("pages", []):
        request_path = run_dir / page["page_request"]
        request = read_json(request_path)
        request["image_backend"] = contract
        write_json(request_path, request)
    print(json.dumps({"image_backend": contract}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
