"""Recipient checks shared by the notifier email paths."""

from email.utils import getaddresses

INTERNAL_DOMAIN = '@redhat.com'


def all_internal(addresses):
    """True when there is at least one recipient and every recipient has a
    Red Hat email address.

    One message goes to all its recipients, so internal-only content (such as
    the RHDP Slack channel) is left out as soon as any recipient is external."""
    parsed = [email.strip().lower() for _, email in getaddresses(list(addresses or []))]
    return bool(parsed) and all(email.endswith(INTERNAL_DOMAIN) and len(email) > len(INTERNAL_DOMAIN) for email in parsed)
