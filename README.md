# Editable PPT（图片转可编辑 PPT）

Turn slide images, a PDF or an image-only deck into a PowerPoint whose text and shapes can be edited.

把幻灯片图片、PDF 或只有图片的 PPT 变成文字和形状都能编辑的 PowerPoint。

An app for [ai-space](https://github.com/ericz-lab/ai-space): an open-source agent skill with a page, so the work happens in a window instead of a terminal.

## Skill source

This app is built on work by other people. The skill is theirs; this repository adds the page and the server around it.

| Skill | Author | Licence | Commit used | Where it is here | Changes |
| --- | --- | --- | --- | --- | --- |
| [image-to-editable-ppt-skill](https://github.com/ningzimu/image-to-editable-ppt-skill) | ningzimu | MIT | `b7be494` | skills/image-to-editable-ppt/ | modified: the only picture backend is the Space's `/api/model/image`; the skill's own Codex OAuth, OpenAI-compatible and PaddleOCR paths are removed (see AGENTS.md) |

The upstream licence file is kept with each copy. Every AI capability (the agent, text, pictures, speech) goes through the Space's own interfaces; the app holds no model key.

## Install

```sh
space app install editable-ppt
```

or from the app catalog in the Space's panel.

## What it needs

An agent runtime and a picture model on the Space, and Python 3.10 or newer on the machine (the conversion tools install themselves on first use).

## Develop

`AGENTS.md` describes the files, the data layout and the checks. `bun test` runs the tests.

## Licence

MIT. See `LICENSE`.
