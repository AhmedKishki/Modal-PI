# Questionnaire

`questionnaire`, in `extensions/questionnaire.ts`, lets the agent ask multiple-choice questions in a popup that takes the place of the prompt. One popup can hold several questions, and each also takes a free-text answer. The terminal bell rings when it opens.

- ↑/↓ and Enter pick a choice. **Type something** opens the free-text answer.
- With several questions, ←/→ or Tab moves between them, and the answers are sent together from **Submit**.
- Esc cancels, and the agent is told so.

The file is adapted from Pi's example `questionnaire.ts`.

## Test

```bash
python3 test/questionnaire.py
```
