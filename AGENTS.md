# Repository Guidelines

## Project Structure & Module Organization

This is a full-stack algo trading app. The backend lives in `backend/` and uses FastAPI. Main entry point is `backend/app/main.py`; API routers are in `backend/app/routers/`, business logic in `backend/app/services/`, auth helpers in `backend/app/auth/`, broker adapters in `backend/app/broker/`, database code in `backend/app/db/`, and WebSocket code in `backend/app/websocket/`.

The frontend lives in `frontend/` and uses React, TypeScript, Vite, and Tailwind. Source files are in `frontend/src/`: API clients in `api/`, reusable UI in `components/`, hooks in `hooks/`, and routing in `App.tsx`.

## Build, Test, and Development Commands

- `cd backend && pip install -r requirements.txt`: install backend dependencies.
- `cd backend && uvicorn app.main:app --reload`: run the API on `localhost:8000`.
- `cd frontend && npm install`: install frontend dependencies.
- `cd frontend && npm run dev`: run Vite locally on `localhost:5173`.
- `cd frontend && npm run build`: type-check and build production assets.
- `cd frontend && npm run lint`: run frontend lint checks.
- `cd frontend && npm run preview`: preview the production build.

## Coding Style & Naming Conventions

Use Python modules with snake_case filenames and functions. Keep routers focused on HTTP concerns and place reusable trading, broker, or analytics behavior in `backend/app/services/`. Prefer typed request/response models for new API surfaces.

Frontend code uses TypeScript, React function components, and PascalCase component filenames such as `TradePanel.tsx`. Hooks should be named `useSomething.ts`. Follow the existing two-space JSX indentation and no-semicolon style.

## Testing Guidelines

There is no formal test suite in this checkout yet. Add backend tests under `backend/tests/` with `test_*.py` names. Add frontend tests as `*.test.ts` or `*.test.tsx` beside the component or in `frontend/src/__tests__/`. At minimum, run `npm run build` and `npm run lint`, and manually verify critical trading flows against a safe environment.

## Commit & Pull Request Guidelines

Git history is not available in this working copy, so use clear imperative commits such as `Add strategy backtest endpoint` or `Fix option chain loading state`. Keep each commit scoped to one logical change.

Pull requests should include a summary, testing performed, configuration notes, and screenshots for visible UI changes. Link related issues when available. Call out trading, order placement, authentication, or market-data impact explicitly.

## Security & Configuration Tips

Never commit credentials or access tokens. Use `.env.example`, `backend/.env`, and `frontend/.env` as configuration references, and keep `KITE_API_SECRET`, `OPENAI_API_KEY`, and `SESSION_SECRET` local. Treat `backend/data/` and `backend/cache/` as runtime artifacts unless a change is intentional.
