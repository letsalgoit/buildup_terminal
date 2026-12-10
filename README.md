# Buildup Terminal — Desktop (Tauri + React + TypeScript)

Desktop client for Buildup Terminal v2. UI/UX is a professional rebuild of `Buildup_v1`'s
Electron shell (persistent Market Watch sidebar + floating per-symbol analysis windows with a
Futures/Option Chain view) - see `../docs/PHASE2_STATUS.md` for the full component-by-component
comparison against v1, and `../docs/API_CONTRACT.md`/`../docs/SYNC_CONTRACT.md` for the backend
contract this client implements.

## Develop

```bash
npm install
npm run tauri dev
```

Configure the backend URL + bearer token via the ⚙ icon in the top bar before the app can load
any data (defaults to `http://127.0.0.1:8000` with no token, which will not authenticate against
a real backend).

## Test

```bash
npm run test           # vitest
npx tsc --noEmit        # type check
npm run build           # production frontend build
cd src-tauri && cargo check   # Rust/Tauri config validity
```

## Recommended IDE setup

- [VS Code](https://code.visualstudio.com/) + [Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode) + [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)
