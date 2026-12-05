"""Broker-agnostic enums and type definitions.

These normalise the vocabulary across different broker APIs so the rest
of the application can work with a single set of constants regardless
of which broker adapter is active.
"""
from __future__ import annotations

from enum import Enum


class OrderVariety(str, Enum):
    REGULAR = "regular"
    AMO = "amo"
    ICEBERG = "iceberg"
    AUCTION = "auction"


class TransactionType(str, Enum):
    BUY = "BUY"
    SELL = "SELL"


class ProductType(str, Enum):
    MIS = "MIS"
    CNC = "CNC"
    NRML = "NRML"


class OrderType(str, Enum):
    MARKET = "MARKET"
    LIMIT = "LIMIT"
    SL = "SL"
    SL_M = "SL-M"


class OrderValidity(str, Enum):
    DAY = "DAY"
    IOC = "IOC"
    TTL = "TTL"


class Segment(str, Enum):
    EQUITY = "equity"
    COMMODITY = "commodity"
