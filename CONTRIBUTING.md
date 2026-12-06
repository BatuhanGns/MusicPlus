# Contributing to MusicPlus

Thank you for contributing to MusicPlus! This guide covers issue reporting, Pull Requests, security rules, and adding new languages.

## Reporting Bugs (Issues)

When opening an issue on [GitHub Issues](https://github.com/BatuhanGns/MusicPlus/issues), please include:
- A clear summary of the problem
- Steps to reproduce
- Expected vs. actual behavior
- Browser, OS, and Node.js version
- Relevant console/server logs (**never include secrets, tokens, or personal listening data**)

## Pull Request Process

1. Fork the repository and create a branch from `main` (e.g., `feat/locale-it` or `fix/sync-timeout`).
2. Follow the existing architecture without adding unnecessary dependencies.
3. Preserve multi-user data isolation: user data must always be scoped to the authenticated session (`req.session.uid`).
4. Test locally (`node -c server.js`, `node tests/run-tests.js`).
5. Keep commits focused and descriptive.

## Language Contribution Guide (i18n)

MusicPlus uses a file-based localization system in `locales/`. Adding a new language does **not** require editing application code—the server automatically discovers valid files in `locales/`.

### 1. File Naming & Language Code Standard
- Use standard lowercase ISO 639-1 codes (e.g., `it.json`, `pt.json`, `ja.json`) or BCP-47 language-region tags (e.g., `pt-BR.json`).
- Place the file at `locales/<code>.json`.

### 2. Required `meta` Block & Schema
Every locale file must conform to `locales/schema.json` and include the exact same key structure as `locales/en.json`:

```json
{
 "meta": {
  "code": "it",
  "name": "Italian",
  "nativeName": "Italiano",
  "locale": "it-IT",
  "version": 1
 },
 "common": { ... }
}
```

- `meta.code`: Must match the filename (`<code>.json`).
- `meta.name`: English name of the language.
- `meta.nativeName`: Native name shown in the UI selector (e.g., `Italiano`).
- `meta.locale`: BCP-47 locale tag used for `Intl` date/time/number formatting.
- `meta.version`: Positive integer (`1`).

### 3. Missing Keys & Formatting Rules
- Copy `locales/en.json` as your starting template and translate all values naturally using proper music terminology.
- Preserve interpolation placeholders such as `{count}`, `{name}`, `{message}` verbatim.
- Preserve plural keys (`_one`, `_other`) where present.
- Do not include raw HTML `<script>` tags or executable code inside translation strings.

### 4. Validation Before Submitting
Run a key-parity check against `locales/en.json` and run the test suite (`node tests/run-tests.js`) before opening your Pull Request.

## Security & Privacy

- **Never** commit `.env`, `SPOTIFY_CLIENT_SECRET`, `GOOGLE_PRIVATE_KEY`, `SHEET_ID`, `SESSION_SECRET`, `CRON_KEY`, VAPID private keys, OAuth tokens, or real user listening data.
- Use synthetic/mock data in tests.
- Report security vulnerabilities privately to the maintainer rather than in public issues.

## License

MusicPlus is licensed under **GNU AGPL-3.0 (`AGPL-3.0-only`)**. By submitting a contribution, you agree that your work will be licensed under the same terms.
