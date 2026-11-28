# Amir AI

The assistant on [amiralomari.xyz](https://amiralomari.xyz).

- **Chat window** (`index.html`, `style.css`, `script.js`, `assets/`): served by GitHub Pages at https://amiralomarii.github.io/amirai/. Add `?embed=1` when it is shown inside the website.
- **Server** (`index.js`): runs on Render at https://amirai.onrender.com. It keeps the OpenRouter key private and sends each conversation to the AI model.

## Render settings

- Start command: `node index.js`
- Environment:
  - `OPENROUTER_API_KEY`: required.
  - `OPENROUTER_MODEL`: optional. Default `google/gemini-3.7-flash`.
  - `OPENROUTER_FALLBACK_MODEL`: optional. Default `qwen/qwen3.7-flash`.

## Keeping it awake

`.github/workflows/keep-awake.yml` visits `/health` every 10 minutes so the free Render server does not fall asleep.
