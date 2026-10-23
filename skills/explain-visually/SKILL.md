---
name: explain-visually
description: Explain an unfamiliar project, domain, or system to the user as a short visual walkthrough with one concept per step. Use when the user says they still do not understand, feel overwhelmed by text, or asks to be taught or walked through what something is about in a single session. For multi-session learning programs, use teach instead.
---

# Explain visually

Turn a pile of context into a walkthrough the user can follow in a few minutes. The goal is the
user's mental model, not completeness.

## 1. Gather and cut

Collect the facts already established in the conversation and its sources. Pick the 5 to 8 ideas
the user needs, in the order they build on each other. A good default arc:

1. the world (domain vocabulary, via one everyday analogy);
2. who the client or owner is, with two or three concrete numbers;
3. the core flow, five steps or fewer;
4. the current situation and its problems;
5. what we build and where it sits between existing systems;
6. what makes it tricky;
7. the plan and the next step.

Leave out anything the user does not need to grasp the whole: form codes, regulation numbers,
edge cases, long question lists. Keep those for later answers.

Done when every step has exactly one idea and you can state each in one sentence.

## 2. Build the walkthrough

One self-contained HTML page with a stepper: Prev/Next buttons, progress dots, arrow-key support,
one step visible at a time, a fixed-height stage so the frame does not jump.

Each step contains:

- a numbered label (`3 / 7 · Topic`);
- a plain-language headline that is itself the point;
- one muted lead line;
- one visual: analogy pairs, a numbered journey, a box diagram, stat tiles, or a checklist;
- one closing line, `Inti: ...`, with the takeaway emphasized.

Rules:

- Write in the user's language and register.
- At most about 40 words of prose per step besides labels.
- Introduce each term once, next to its plain meaning, then reuse that exact term.
- Prefer a familiar analogy for jargon-heavy domains.
- Mobile: stack columns under 600px.

Check the page at 728px and 390px wide and confirm no step overflows or truncates. Use the
client's HTML preview tool when it has one (in T3 Code, `html_preview`, then `html_render` to show
it); otherwise open the file with a browser automation tool when one is installed. Then give the
local file path. If no preview or browser tool exists, say the widths were not checked.

Done when the page renders without console errors at both widths and every step fits its stage,
or the report says which check could not run.

## 3. Reply

After the walkthrough, reply with at most three sentences: how to use it, one sentence that sums
up the whole thing, and an invitation to name the step that is still unclear. Do not repeat the
walkthrough in text.

When the user names a step, explain only that step again, more slowly, in the same style.

## Completion

The explanation is complete when the user can follow every step without outside context and the
reply adds nothing the walkthrough already says.
