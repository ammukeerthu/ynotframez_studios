import re

import phonenumbers


PHONE_CHARACTERS = re.compile(r"\+?[0-9 ().-]+")
PHONE_SEPARATORS = str.maketrans("", "", " ().-")


def indian_mobile_with_country_code(value: str) -> str | None:
    """Recognize local Indian mobile formats without guessing other countries."""
    value = value.strip()
    if not PHONE_CHARACTERS.fullmatch(value):
        return None
    digits = value.translate(PHONE_SEPARATORS)
    match = re.fullmatch(r"(?:0|91)?([6-9][0-9]{9})", digits)
    return f"+91{match[1]}" if match else None


def normalize_booking_phone(value: str) -> str:
    value = value.strip()
    message = "Enter a complete phone number with its country code, such as +91 98765 43210."
    if PHONE_CHARACTERS.fullmatch(value):
        indian_mobile = indian_mobile_with_country_code(value)
        if indian_mobile:
            return indian_mobile
        if value.startswith("+"):
            try:
                parsed = phonenumbers.parse(value)
            except phonenumbers.NumberParseException:
                raise ValueError(message) from None
            code_prefix = re.match(r"\+([0-9]{1,3}) ", value)
            if code_prefix and int(code_prefix[1]) != parsed.country_code:
                raise ValueError("Enter the complete country calling code, such as +44 for the UK.")
            if phonenumbers.is_possible_number(parsed):
                return phonenumbers.format_number(parsed, phonenumbers.PhoneNumberFormat.E164)
    raise ValueError(message)


def normalize_whatsapp_phone(value: str) -> str:
    # The provider sends international sender IDs, sometimes without a plus.
    sender = value.strip()
    if indian_mobile := indian_mobile_with_country_code(sender):
        return indian_mobile
    international = sender if sender.startswith("+") else f"+{sender}"
    compact = international.translate(PHONE_SEPARATORS)
    if not PHONE_CHARACTERS.fullmatch(international) or not re.fullmatch(r"\+[1-9][0-9]{6,14}", compact):
        raise ValueError("Enter a valid international sender number.")
    return compact
