"""Turn whatever the hub wrote into words a person would say out loud."""

import re
import unicodedata
from datetime import date

ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"]
TENS = ["_", "_", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]
SCALES = [(10**12, "trillion"), (10**9, "billion"), (10**6, "million"), (1000, "thousand")]
IRREGULAR = {
    "one": "first", "two": "second", "three": "third", "five": "fifth",
    "eight": "eighth", "nine": "ninth", "twelve": "twelfth",
}
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

# symbol: (one, many). Matched only straight after a number.
UNITS = {
    "°C": ("degree", "degrees"), "°F": ("degree", "degrees"), "°": ("degree", "degrees"),
    "km/h": ("kilometer per hour", "kilometers per hour"),
    "kph": ("kilometer per hour", "kilometers per hour"),
    "mph": ("mile per hour", "miles per hour"),
    "m/s": ("meter per second", "meters per second"),
    "km": ("kilometer", "kilometers"), "cm": ("centimeter", "centimeters"),
    "mm": ("millimeter", "millimeters"), "m": ("meter", "meters"),
    "mi": ("mile", "miles"), "ft": ("foot", "feet"),
    "kg": ("kilogram", "kilograms"), "mg": ("milligram", "milligrams"), "g": ("gram", "grams"),
    "lbs": ("pound", "pounds"), "lb": ("pound", "pounds"), "oz": ("ounce", "ounces"),
    "ml": ("milliliter", "milliliters"), "mL": ("milliliter", "milliliters"),
    "L": ("liter", "liters"), "tbsp": ("tablespoon", "tablespoons"),
    "tsp": ("teaspoon", "teaspoons"),
    "KB": ("kilobyte", "kilobytes"), "MB": ("megabyte", "megabytes"),
    "GB": ("gigabyte", "gigabytes"), "TB": ("terabyte", "terabytes"),
    "Mbps": ("megabit per second", "megabits per second"),
    "Gbps": ("gigabit per second", "gigabits per second"),
    "ms": ("millisecond", "milliseconds"), "s": ("second", "seconds"),
    "secs": ("second", "seconds"), "sec": ("second", "seconds"),
    "mins": ("minute", "minutes"), "min": ("minute", "minutes"),
    "hrs": ("hour", "hours"), "hr": ("hour", "hours"), "h": ("hour", "hours"),
    "kWh": ("kilowatt hour", "kilowatt hours"), "kW": ("kilowatt", "kilowatts"),
    "W": ("watt", "watts"), "V": ("volt", "volts"),
    "GHz": ("gigahertz", "gigahertz"), "MHz": ("megahertz", "megahertz"),
    "kHz": ("kilohertz", "kilohertz"), "Hz": ("hertz", "hertz"),
    "dB": ("decibel", "decibels"), "fps": ("frame per second", "frames per second"),
    "bpm": ("beat per minute", "beats per minute"), "px": ("pixel", "pixels"),
}
MONEY = {"$": ("dollar", "cent"), "£": ("pound", "penny"), "€": ("euro", "cent")}

NUM = r"\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?"
UNIT = "|".join(re.escape(u) for u in sorted(UNITS, key=len, reverse=True))


def integer(n: int) -> str:
    if n < 0:
        return "minus " + integer(-n)
    if n < 20:
        return ONES[n]
    if n < 100:
        return TENS[n // 10] + (f"-{ONES[n % 10]}" if n % 10 else "")
    if n < 1000:
        return f"{ONES[n // 100]} hundred" + (f" {integer(n % 100)}" if n % 100 else "")
    for size, name in SCALES:
        if n >= size:
            if n // size >= 1000:
                break
            return f"{integer(n // size)} {name}" + (f" {integer(n % size)}" if n % size else "")
    return digits(str(n))


def digits(text: str) -> str:
    return " ".join(ONES[int(c)] for c in text if c.isdigit())


def number(text: str) -> str:
    whole, _, part = text.replace(",", "").partition(".")
    if len(whole) > 1 and whole[0] == "0" and not part:
        return digits(whole)
    return integer(int(whole)) + (f" point {digits(part)}" if part else "")


def ordinal(n: int) -> str:
    head, sep, last = re.fullmatch(r"(.*?)([ -]?)(\w+)", integer(n)).groups()
    if last in IRREGULAR:
        last = IRREGULAR[last]
    elif last.endswith("y"):
        last = last[:-1] + "ieth"
    else:
        last += "th"
    return head + sep + last


def year(n: int) -> str:
    if 2000 <= n < 2010 or n % 1000 == 0:
        return integer(n)
    if n % 100 == 0:
        return f"{integer(n // 100)} hundred"
    low = f"oh {ONES[n % 100]}" if n % 100 < 10 else integer(n % 100)
    return f"{integer(n // 100)} {low}"


def _half(said: str, half: str, rest: str) -> str:
    """Add AM or PM. The dot of "p.m." only ends the sentence when a new one follows."""
    ends = half.endswith(".") and ("." not in half[:-1] or re.match(r"\s*$|\s+[A-Z\"]", rest))
    return f"{said} {half[0].upper()} M" + ("." if ends else "")


def _clock(m: re.Match) -> str:
    hour, minute, second = int(m[1]), int(m[2]), m[3]
    half = m[4] or ""
    if second is not None:  # 1:02:03 is a length of time, not a time of day
        parts = [(hour, "hour"), (minute, "minute"), (int(second), "second")]
        return " ".join(f"{integer(n)} {w}{'' if n == 1 else 's'}" for n, w in parts if n)
    if not half and (hour > 12 or m[1].startswith("0")):
        half = "pm" if hour >= 12 else "am"
        hour = hour % 12 or 12
    said = integer(hour)
    if minute:
        said += f" oh {ONES[minute]}" if minute < 10 else f" {integer(minute)}"
    elif not half:
        said += " o'clock"
    return _half(said, half, m.string[m.end():]) if half else said


def _date(m: re.Match) -> str:
    try:
        d = date(int(m[1]), int(m[2]), int(m[3]))
    except ValueError:
        return m[0]
    return f"{MONTHS[d.month - 1]} {ordinal(d.day)}, {year(d.year)}"


def _us_date(m: re.Match) -> str:
    month, day = int(m[1]), int(m[2])
    if month > 12:
        month, day = day, month
    if not (1 <= month <= 12 and 1 <= day <= 31):
        return m[0]
    return f"{MONTHS[month - 1]} {ordinal(day)}, {year(int(m[3]))}"


def _fraction(m: re.Match) -> str:
    top, name = int(m[1]), {"2": "half", "3": "third", "4": "quarter"}[m[2]]
    return f"{integer(top)} {name}" + ("" if top == 1 else "s")


def _money(m: re.Match) -> str:
    big, small = MONEY[m[1]]
    whole, _, part = m[2].replace(",", "").partition(".")
    if m[3]:
        scale = {"k": "thousand", "m": "million", "b": "billion"}.get(m[3].lower(), m[3].strip())
        return f"{number(m[2])} {scale} {big}s"
    pounds, cents = int(whole), int((part + "00")[:2]) if part else 0
    said = []
    if pounds or not cents:
        said.append(f"{integer(pounds)} {big}{'' if pounds == 1 else 's'}")
    if cents:
        many = "pence" if small == "penny" else small + "s"
        said.append(f"{integer(cents)} {small if cents == 1 else many}")
    return " and ".join(said)


def _unit(m: re.Match) -> str:
    one, many = UNITS[m[2]]
    said = f"{number(m[1])} {one if m[1] == '1' else many}"
    return said + {"°C": " Celsius", "°F": " Fahrenheit"}.get(m[2], "")


def _year_in_date(m: re.Match) -> str:
    return f"{m[1]} {ordinal(int(m[2]))}" + (f", {year(int(m[3]))}" if m[3] else "")


def strip_markdown(text: str) -> str:
    text = re.sub(r"```.*?(?:```|\Z)", " ", text, flags=re.DOTALL)
    text = re.sub(r"<!--.*?-->|</?[a-zA-Z][^<>]*>", " ", text, flags=re.DOTALL)
    text = re.sub(r"!\[([^\]]*)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"<?https?://(?:www\.)?([^\s/>)\]]+)[^\s>)\]]*>?", r"\1", text)
    lines = []
    for line in text.splitlines():
        if re.fullmatch(r"[\s|:*_=-]*", line):  # rules, table borders, blank lines
            continue
        bare = re.sub(r"^\s*(?:>\s*)*(?:#{1,6}\s+|[-*+•]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)?", "", line)
        listed = bare != line.lstrip()
        if "|" in bare.strip()[:1]:
            bare, listed = ", ".join(c.strip() for c in bare.strip().strip("|").split("|") if c.strip()), True
        bare = bare.strip()
        # Headings and list items rarely end in a stop, and need one to be read as separate thoughts.
        if listed and bare and bare[-1] not in ".!?:;,…":
            bare += "."
        lines.append(bare)
    text = " ".join(lines)
    text = re.sub(r"(?<=\d)\s?\*\s?(?=\d)", " times ", text)
    text = re.sub(r"(\*\*\*|\*\*|\*|~~|`+)(?=\S)(.+?)(?<=\S)\1", r"\2", text)
    text = re.sub(r"(?<!\w)(__|_)(?=\S)(.+?)(?<=\S)\1(?!\w)", r"\2", text)
    return re.sub(r"\\([\\`*_{}\[\]()#+.!|~>-])", r"\1", text)


def strip_emoji(text: str) -> str:
    text = re.sub(r"[0-9#*]\ufe0f?\u20e3", " ", text)
    keep = "°+=<>|~^$£€"
    return "".join(
        " " if c not in keep and (unicodedata.category(c) in ("So", "Sk", "Cs", "Co", "Cn")
                                  or 0x1F000 <= ord(c) <= 0x1FAFF) else
        "" if c in "\u200d\ufe0e\ufe0f\u200b\u2060\ufeff" else c
        for c in text
    )


def say_numbers(text: str) -> str:
    sub = re.sub
    text = sub(r"\b(\d{1,2})/(\d{1,2})/((?:19|20)\d\d)\b", _us_date, text)
    text = sub(r"\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\.? (?=\d)",
               lambda m: next(name for name in MONTHS if name.startswith(m[1][:3])) + " ", text)
    # Phone numbers go digit by digit.
    text = sub(r"(?<![\w-])(?:\+?1[ -])?(?:\(?\d{3}\)?[ -])?\d{3}-\d{4}(?![\w-])",
               lambda m: ", ".join(digits(part) for part in re.findall(r"\d+", m[0])), text)
    text = sub(r"(?<=\d)\s?[-–—]\s?(?=\d{1,2}:\d\d)", " to ", text)
    month = "|".join(MONTHS)
    text = sub(r"\b(\d{4})-(\d\d)-(\d\d)(?:T[\d:.]+(?:Z|[+-]\d\d:?\d\d)?)?\b", _date, text)
    text = sub(rf"\b({month}) (\d{{1,2}})(?:st|nd|rd|th)?(?:,? (\d{{4}}))?\b", _year_in_date, text)
    text = sub(r"\b(\d{1,2}):([0-5]\d)(?::([0-5]\d))?(?:\s?([ap]\.?m\b\.?))?(?!\w)", _clock, text, flags=re.IGNORECASE)
    text = sub(r"\b(1[0-2]|[1-9])\s?([ap]\.?m\b\.?)",
               lambda m: _half(integer(int(m[1])), m[2], m.string[m.end():]), text, flags=re.IGNORECASE)
    text = sub(rf"([$£€])({NUM})(\s?(?:thousand|million|billion|trillion)\b|[kKmMbB]\b)?", _money, text)
    text = sub(r"\b[vV]?(\d+(?:\.\d+){2,})\b", lambda m: " point ".join(integer(int(p)) for p in m[1].split(".")), text)
    text = sub(r"\b[vV](\d+(?:\.\d+)?)\b", lambda m: "version " + number(m[1]), text)
    text = sub(r"(?<![\w.])#(\d+)\b", r"number \1", text)
    text = sub(r"\b([1-3])/([234])(?= (?:of an? |an? )?(?:cup|teaspoon|tablespoon|tsp|tbsp|inch|mile|hour|pound|liter)s?\b)",
               _fraction, text)
    text = sub(r"\b(\d+)/(\d+)\b", r"\1 out of \2", text)
    text = sub(r"\b(\d+):(\d+)\b", r"\1 to \2", text)
    text = sub(r"(?<=[A-Za-z]):(?=\d)", " ", text)
    text = sub(rf"(?<![\w.])({NUM})\s?[-–—]\s?(?=(?:{NUM})(?![\d-]))", r"\1 to ", text)
    text = sub(r"(?<![\w.])[-−](?=\d)", "minus ", text)
    # 1h30m and 5m 20s: a bare m next to an h or an s means minutes.
    text = sub(r"\b(\d+)h\s?(\d+)m?\b", r"\1 hr \2 min", text)
    text = sub(r"\b(\d+)m\s?(\d+)s\b", r"\1 min \2 sec", text)
    text = sub(rf"(?<![\w.])({NUM})\s?({UNIT})(?![\w/])", _unit, text)
    text = sub(r"\btsp\b", "teaspoon", sub(r"\btbsp\b", "tablespoon", text))
    text = sub(rf"(?<![\w.])({NUM})\s?%", lambda m: number(m[1]) + " percent", text)
    text = sub(r"\b(\d+)(?:st|nd|rd|th)\b", lambda m: ordinal(int(m[1])), text)
    text = sub(r"\b(in|since|by|from|until|of) ((?:19|20)\d\d)\b", lambda m: f"{m[1]} {year(int(m[2]))}", text)
    text = sub(r"\b(\d+)x\b", lambda m: integer(int(m[1])) + " times", text)
    # "4K" and "3D" are said apart. "T3" and "MP3" stay whole: Kokoro reads those well.
    text = sub(rf"(?<![A-Za-z\d.])({NUM})(?=([A-Za-z])?)", lambda m: number(m[1]) + (" " if m[2] else ""), text)
    return text


def speakable(text: str) -> str:
    text = unicodedata.normalize("NFC", text).replace("’", "'").replace("“", '"').replace("”", '"')
    text = strip_emoji(strip_markdown(text))
    text = say_numbers(text)
    text = re.sub(r"\b([CF])#", r"\1 sharp", text)
    text = re.sub(r"\s*(?:->|=>|→)\s*", " to ", text)
    text = re.sub(r"\s*&\s*", " and ", text)
    text = re.sub(r"\s*[—–]\s*|\s+-+\s+", ", ", text)
    text = re.sub(r"(?<=\w)[_/](?=\w)", " ", text)
    text = re.sub(r"(?<=\w)\s*=\s*(?=\w)", " equals ", text)
    text = re.sub(r"\s\+\s", " plus ", text)
    text = re.sub(r"[*_`~|<>^{}\[\]\\#=]", " ", text)
    text = re.sub(r"\s+", " ", text)
    text = re.sub(r"\s+([,.!?;:])", r"\1", text)
    text = re.sub(r",(?:\s*,)+", ",", text).strip(" ,;:-")
    return text if re.search(r"[^\W_]", text) else ""
