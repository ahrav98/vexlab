# Train VEX Coach and Code Mode

VEX Lab has a small trainer agent for its two main AI modes:

- **VEX Coach** (`vex` mode) answers building, wiring, rules, and strategy questions.
- **Code Mode** (`code` mode) writes complete VEXcode Python programs. Blend mode uses both.

The trainer does not change model weights. It makes the AIs better by building a set of **verified examples** and adding the best match to the system prompt as a style and API reference. This works with the free Gemini, Groq, and OpenRouter keys the app already uses. No extra service is needed.

## Run the trainer

```bash
npm run train:vex
```

The command loads keys from `.env`, `.env.local`, or project secrets. It prints one line for each case, then a summary. The first run takes about a minute because it calls the AI providers one at a time.

Options:

```bash
npm run train:vex -- --help
npm run train:vex -- --only=code
npm run train:vex -- --only=vex
npm run train:vex -- --ids=code-v5-drive,vex-iq-match
npm run train:vex -- --limit=4
npm run train:vex -- --dry-run
npm run train:vex -- --out=.data/my-training.json
```

Use `--dry-run` to check answers without writing the file.

## How each answer is checked

1. The trainer builds a robot from one of the app's own templates (`v5-drive`, `v5-arm`, `v5-sensors`, or `iq-arm`). It sends the same robot text and mode the app sends to the chat server.
2. **Code Mode:** the reply must contain a complete Python code block. The block must pass `checkCode` with no errors and no warnings. If it has problems, the trainer calls the code fixer once and checks the fixed program again. The code must also include the actions named by the case (for example `drive_for` and `turn_for` for a drive-and-turn case, and `Competition`, `autonomous`, and `driver_control` for a match program). Each case gets at most two Code Mode tries.
3. **VEX Coach:** the reply must be non-empty and have at most 240 words of prose. Any code block that looks like VEXcode must pass `checkCode`. Each case can require key facts (for example "3-wire" for the V5 Bumper Switch) and forbid known wrong facts (for example "2-wire"). Each case gets at most two tries.
4. Verified examples are saved in `server/vex-training.json`. Failed cases are reported and do not erase an older verified example with the same id.
5. The trainer exits with code 1 when any selected case fails or when no case passes. Use `--dry-run` to test without changing the saved data.

## How the examples reach the AIs

At request time, `server/ai.ts` asks `server/training.ts` for one example that matches:

- the same mode (`vex` or `code`),
- the same platform (V5 or IQ), and
- words shared by the user's request and the example's request or tags.

The example is added to the system prompt with a note that it can come from a different robot and that the current `ROBOT` section controls parts, ports, roles, and platform. If no example matches, no example is added. The training file is read again when it changes, so you do not need to restart the server after training.

The saved examples use only generic template robots. They do not contain user robots, chats, or account data.

## Add or change training cases

Edit `TRAINING_CASES` in `server/trainer.ts`:

```ts
{
  id: 'code-iq-arm',
  mode: 'code',
  platform: 'iq',
  templateId: 'iq-arm',
  request: 'Raise the arm half a turn, then lower it half a turn.',
  tags: ['arm', 'lift', 'raise', 'lower', 'motor', 'iq'],
}
```

Use a new `id` when you add a case, then run the trainer with `--ids=<new-id>`.

You can also add checks to a case:

- `requiredCode`: a list of word groups. The code must include at least one word from each group.
- `requiredText`: a list of word groups. The VEX Coach reply must include at least one word from each group.
- `forbiddenText`: a list of wrong facts. The VEX Coach reply must not include any of them.

See the existing cases in `server/trainer.ts` for examples.

## Files

- `server/trainer.ts` - trainer agent, robot template cases, checks, repair step, and file writer.
- `server/training.ts` - reads and cleans training data, selects the best example, and formats the prompt block.
- `server/vex-training.json` - verified examples used by the app.
- `server/ai.ts` - adds a matching example to VEX Coach, Code Mode, and Blend prompts.
- `scripts/train-vex-ai.ts` - command line runner for `npm run train:vex`.
- `tests/trainer.test.ts` - tests for cleaning, example selection, prompt injection, repair, and failure handling.

## Notes

- The trainer uses the same providers as the app (`server/providers.ts`). Free daily limits can run out if you train many cases often.
- No API keys are written to the training file or printed by the trainer.
- This is prompt-level training with verified examples. Fine-tuning model weights needs a provider that supports it and is not part of this setup.
