# Spelt

Spelt is a Chrome extension for learning what words mean and how to spell them. Save a word as you read or pick a five-word collection. Spelt schedules spelling and meaning reviews separately using spaced repetition.

## Features

- **Word discovery**: Check word spelling against dictionary data, inspect definitions, audio pronunciations, and IPA transcriptions.
- **Practice** gives you a definition and a sentence with the word hidden, or asks you to recall what a word means.
- **IELTS Listening mistakes**: Save what you wrote and the correct answer for plural endings, hyphens, word spacing, spelling, and other word errors. Use **Add another mistake** to prepare several rows, each with its own context or reminder, then save them together. A duplicate or invalid row keeps the entire batch unsaved so you can fix it. Filter your notebook and type corrections in short reviews. Large notebooks show 50 entries per page; reviews still include every matching mistake. Misses repeat; correct answers return after 1, 3, 7, 14, then 30 days. The notebook is local and included in JSON backups.
- **Word Vault**: Filter, sort, edit, and bulk-manage your vocabulary list.
- **Study Statistics**: Track review accuracy, card maturity distribution, daily activity, and frequent spelling errors.
- **AI assistant** offers spelling hints, explanations, sentence feedback, and vocabulary updates. Choose [ChatGPT](#chatgpt), Gemini with your own API key, or Off. Switching providers keeps your saved Gemini keys.

## Keyboard Shortcuts

- **Global Extension Shortcut**: `Cmd+Shift+S` (Mac) / `Ctrl+Shift+S` (Windows)
- **Discover**: `Enter` to verify, `Space` to play audio, `Esc` to close card
- **Practice**: `Enter` to check answer, `1`–`5` to rate review recall (Again to Mastered)

## Local Development & Installation

Use Node.js 20.19 or newer. Run `npm ci` and `npm run build` before loading the project folder as an unpacked extension in Chrome (`chrome://extensions`).

```bash
# Compile popup HTML
npm run build

# Run unit tests
npm test

# Run linter
npm run lint

# Compile popup HTML and run full check
npm run check
```

## ChatGPT

Spelt uses [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source) with a local helper on macOS and Linux. Eligible requests use your ChatGPT plan or credits. You can [manage usage in ChatGPT](https://chatgpt.com/settings/usage). You don't need Codex or an OpenAI API key.

After installing dependencies, run `npm run chatgpt:install` from the project folder. This registers the helper for Chrome and the unpacked extension at this path. If your extension ID differs, use the command under **Set up the local helper** in Spelt. For Chromium, use `npm run chatgpt:install -- --browser chromium`. Rerun the install command after updating the helper or moving Node.js.

Reload Spelt at `chrome://extensions`. In **Settings → AI assistant**, choose **ChatGPT → Continue with ChatGPT** and review the permissions on OpenAI's page. You can close the popup while signing in. Background coaching and vocabulary updates require a separate opt-in for each ChatGPT account. If a request fails, Spelt never sends it to another provider automatically.

The helper receives the sign-in callback on this computer and keeps tokens in an owner-only file under `~/.config/spelt/`. Chrome stores account labels and connection status. AI features send the relevant words, examples, writing, or review statistics to the selected provider. **Off** stops AI requests. To disconnect, choose **Sign out** for each account before removing the helper with `npm run chatgpt:install -- --remove`.

## License

MIT

## Daily practice

**Today** shows your daily goal, words ready to revisit, the last seven days of activity, and three optional five-word collections. Each collection includes examples and memory cues, works offline and leaves existing words intact. Only saved reviews count toward the goal.

The Practice badge counts each due word once. Today shows how many spelling and recall reviews those words need. **Mastered** archives the whole word. **Re-study** in the Vault makes it available immediately in its enabled modes and preserves its history.

In **Recall**, try to remember the meaning before opening the optional sentence clue. In **Spelling**, listen to the word or ask for its first letter. If you miss a spelling, Spelt marks the tricky letters. **Cover & retry** lets you type it again from memory. Repeated mistakes get a short guided exercise.

Rate the card once to save your original answer and schedule the next review. A covered retry gives no extra credit. **Again** puts the card back in the queue. Study time pauses when you leave Practice or hide the tab. Older reviews without a recorded answer use the rating to estimate accuracy.

**Lamplight** is the default appearance. You can choose **Paper** or **Follow your device** in Settings. Daily goals of 5, 10, or 20 reviews and appearance preferences are saved locally. The interface works in the 420 × 600 Chrome popup, the standalone window, and a full extension page. Fonts and illustrations are bundled with Spelt.

**Pop out** opens a separate standard Chrome window with its normal toolbar and title bar. Move and resize it using Chrome's native controls. Spelt remembers its position but does not force focus, capture header drags, or snap the window back to a fixed width. Older standalone popup windows are moved into a normal window without reloading their tab, so in-progress entries stay intact.

### Browser verification

```bash
npx playwright install chromium
npm run test:ui

# Check ChatGPT sign-in and provider switching with a simulated account and local helper
npm run test:chatgpt

# Check card deletion and spelling rescue
npm run test:practice

# Check IELTS mistake capture, review, persistence, and backup restoration
npm run test:ielts

# Check standalone window creation, migration, drafts, and focus with visible test windows
npm run test:popout
```

The UI regression script loads the actual unpacked extension and its service worker in a disposable browser profile. It checks collection deduplication, correct and incorrect reviews, independent recall scheduling, settings persistence, keyboard navigation, search, and both appearances at 320, 420, 580, and 1200 pixels. It uses controlled dictionary responses and writes screenshots and a report to `artifacts/learning-qa/`. It never opens your normal browser profile.

The standalone window check uses visible windows in a disposable profile, but its clicks are injected through DevTools. Passing it verifies window lifecycle and page interaction; it does not establish that macOS delivers a physical click to an inactive window. For that check, repeatedly switch to another Chrome window, then click a Spelt input directly and type without first touching the title bar. Check two unsaved IELTS rows, a dropdown, and a Discover input.

Set `SPELT_CHROMIUM_PATH` to use an existing Chromium executable. Set `SPELT_AXE_PATH` to an existing `axe.min.js` to include optional WCAG checks. Regenerate PNG extension icons from the vector source with `npm run icons`.

The app's learning views work without AI. Live dictionary lookup, pronunciation, translation, and optional AI features still use their respective services. Saved words can be reviewed offline. Export and import preserve memory notes, tags, and recorded answer results.
