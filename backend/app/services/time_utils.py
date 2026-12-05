"""Timestamp parsing shared by broker execution and reporting."""
import re
from datetime import datetime


def parse_iso_datetime(value) -> datetime:
    # PostgreSQL trims fractional zeros; Python 3.9 accepts only 3 or 6 digits.
    text = re.sub(
        r"(\d{2}:\d{2}:\d{2})\.(\d+)",
        lambda match: match[1] + "." + match[2].ljust(6, "0")[:6],
        str(value).replace("Z", "+00:00"),
    )
    return datetime.fromisoformat(text)
