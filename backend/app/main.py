"""FastAPI application entry point."""
import logging
import asyncio
from contextlib import suppress

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.config import settings
from app.db.database import init_db
from app.routers import auth, market, orders, ai, account, signals, strategy_intelligence, data, social
from app.services.fno_rules import seed_default_specs
from app.services.social_trading_service import seed_social_trading_data
from app.websocket.price_stream import router as ws_router
from app.routers import admin, follower
from app.services.admin_service import seed_admin
from app.errors import error_body, request_id

logger = logging.getLogger(__name__)

app = FastAPI(
    title="Algo Trading API",
    description="Trading application with Kite integration and AI analysis",
    version="1.0.0",
)


@app.exception_handler(StarletteHTTPException)
async def public_http_error(request: Request, exc: StarletteHTTPException):
    reference = request_id()
    detail = exc.detail if isinstance(exc.detail, str) else "The request could not be completed."
    code = (exc.headers or {}).get("X-Error-Code")
    action = (exc.headers or {}).get("X-Error-Action")
    if exc.status_code >= 500 and exc.status_code != 503:
        logger.warning("Server error response [%s] %s %s", reference, request.method, request.url.path)
        detail = f"We could not complete this request. Please retry. Reference: {reference}."
        code = "INTERNAL_ERROR"
        action = "RETRY"
    if exc.status_code == 401:
        action = action or "SIGN_IN"
    elif exc.status_code == 409 and "broker" in detail.lower():
        action = action or "CONNECT_BROKER"
    return JSONResponse(
        status_code=exc.status_code,
        content=error_body(detail, status_code=exc.status_code, reference=reference, code=code, action=action),
        headers={**(exc.headers or {}), "X-Request-ID": reference},
    )


@app.exception_handler(RequestValidationError)
async def public_validation_error(request: Request, exc: RequestValidationError):
    reference = request_id()
    issue = exc.errors()[0] if exc.errors() else {}
    location = ".".join(str(part) for part in issue.get("loc", [])[1:]) or "request"
    reason = str(issue.get("msg") or "invalid value")
    message = f"Check {location}: {reason}."
    return JSONResponse(
        status_code=422,
        content=error_body(message, status_code=422, reference=reference, code="VALIDATION_FAILED"),
        headers={"X-Request-ID": reference},
    )


@app.exception_handler(Exception)
async def public_internal_error(request: Request, exc: Exception):
    reference = request_id()
    logger.error(
        "Unhandled API error [%s] %s %s",
        reference,
        request.method,
        request.url.path,
        exc_info=(type(exc), exc, exc.__traceback__),
    )
    message = f"We could not complete this request. Please retry. Reference: {reference}."
    return JSONResponse(
        status_code=500,
        content=error_body(message, status_code=500, reference=reference, code="INTERNAL_ERROR", action="RETRY"),
        headers={"X-Request-ID": reference},
    )


@app.on_event("startup")
def startup_init_db():
    """Initialize SQLite schema and seed F&O defaults on first run."""
    init_db()
    seed_default_specs()
    seed_social_trading_data()
    seed_admin()
    logger.info("Database initialized")


@app.on_event("startup")
async def start_copy_monitor():
    from app.services.follower_copy_service import monitor_loop, performance_monitor_loop
    app.state.copy_monitor = asyncio.create_task(monitor_loop())
    app.state.performance_monitor = asyncio.create_task(performance_monitor_loop())


@app.on_event("shutdown")
async def stop_copy_monitor():
    for name in ("copy_monitor", "performance_monitor"):
        task = getattr(app.state, name, None)
        if task:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        settings.FRONTEND_URL,
        "http://localhost:5173",
        "http://localhost:5174",
        "http://localhost:5175",
        "http://localhost:5176",
        "http://localhost:5177",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:5174",
        "http://127.0.0.1:5175",
        "http://127.0.0.1:5176",
        "http://127.0.0.1:5177",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router, prefix="/api/auth", tags=["auth"])
app.include_router(market.router, prefix="/api/market", tags=["market"])
app.include_router(orders.router, prefix="/api/orders", tags=["orders"])
app.include_router(ai.router, prefix="/api/ai", tags=["ai"])
app.include_router(account.router, prefix="/api/account", tags=["account"])
app.include_router(signals.router, prefix="/api/signals", tags=["signals"])
app.include_router(
    strategy_intelligence.router,
    prefix="/api/strategy",
    tags=["strategy-intelligence"],
)
app.include_router(
    data.router,
    prefix="/api/data",
    tags=["data"],
)
app.include_router(social.router, prefix="/api/social", tags=["social-trading"])
app.include_router(follower.router, prefix="/api/follower", tags=["follower-copy"])
app.include_router(admin.router, prefix="/api/admin", tags=["admin"])
app.include_router(ws_router, tags=["websocket"])


@app.get("/health")
async def health():
    """Health check endpoint."""
    return {"status": "ok"}
