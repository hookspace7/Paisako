# Algo Trading Application

A full-stack algo trading application integrating Zerodha Kite for Indian market data and trade execution, with OpenAI (GPT-4) for AI-powered chart analysis.

## Architecture

- **Backend**: FastAPI (Python) - Kite OAuth, market data, orders, AI analysis, WebSocket
- **Frontend**: React + TypeScript + Vite + Tailwind - Dashboard, charts, trade panel, AI chat
- **Integrations**: Zerodha Kite API, OpenAI Chat API, GPT-4 Vision

## Prerequisites

- Python 3.10+
- Node.js 18+
- Zerodha Kite Connect developer account ([developers.kite.trade](https://developers.kite.trade))
- OpenAI API key
- Kite Connect subscription (Rs. 500/month for historical + real-time data)

## Setup

### 1. Backend

```bash
cd backend
cp ../.env.example .env
# Edit .env with your credentials:
# KITE_API_KEY=xxx
# KITE_API_SECRET=xxx
# OPENAI_API_KEY=xxx
# KITE_REDIRECT_URI=http://localhost:8000/api/auth/callback
# FRONTEND_URL=http://localhost:5173
# SESSION_SECRET=your-random-secret
pip install -r requirements.txt
uvicorn app.main:app --reload
```

For a Vercel frontend calling a Railway API, set `FRONTEND_URL` on the API
to the exact frontend origin (for example `https://paisako-gwsm.vercel.app`,
without a trailing slash). HTTPS frontends default to `Secure; SameSite=None`
session cookies so the browser can send them to the API across sites.
Local HTTP development defaults to `SameSite=Lax` without `Secure`.
Override these with `SESSION_COOKIE_SECURE=true|false` and
`SESSION_COOKIE_SAMESITE=none|lax|strict` if needed; `none` requires `Secure`.
Browsers that block third-party cookies require a same-site API/proxy setup.
Redeploy the backend after changing these settings.

### 2. Kite Developer Console

1. Create app at [developers.kite.trade](https://developers.kite.trade)
2. Set redirect URL to `http://localhost:8000/api/auth/callback` (or your backend URL)
3. Copy API Key and API Secret to `.env`

### 3. Frontend

```bash
cd frontend
npm install
npm run dev
```

The app runs at `http://localhost:5173`. API requests are proxied to the backend at `http://localhost:8000`.

### 4. First Login

1. Open `http://localhost:5173`
2. You will be redirected to Kite login
3. Log in with your Zerodha credentials
4. After success, you are redirected back to the dashboard

## Features

- **Dashboard**: Watchlist with live prices (WebSocket), add/remove symbols
- **Charts**: Interactive OHLC candlestick charts (lightweight-charts) with interval selection
- **Trade**: Place MARKET/LIMIT orders (MIS/CNC), view and cancel orders
- **AI Analysis**: Enter symbol and optional message; get structured + vision analysis from GPT-4

## Environment Variables

| Variable | Description |
|----------|-------------|
| KITE_API_KEY | Kite Connect API key |
| KITE_API_SECRET | Kite Connect API secret |
| KITE_REDIRECT_URI | OAuth callback URL (must match Kite console) |
| OPENAI_API_KEY | OpenAI API key for analysis |
| FRONTEND_URL | Frontend URL for post-login redirect |
| SESSION_SECRET | Secret for signing session cookies |

## Project Structure

```
trading-app/
├── backend/
│   ├── app/
│   │   ├── main.py
│   │   ├── config.py
│   │   ├── auth/
│   │   ├── routers/
│   │   ├── services/
│   │   └── websocket/
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── api/
│   │   └── hooks/
│   └── package.json
└── README.md
```
