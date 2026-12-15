# ADR-0061: Seeing a typed password, and clearing one left alone

- Status: accepted
- Date: 2026-12-15

## Context

A password with a character missing was refused on the phone, with no way to see why. The owner asked for an
eye on password boxes, on the web and the phone, and for a typed password to be cleared when the sign-in screen is left
alone, since it can now be shown to whoever picks the device up.

## Decision

- **An eye at the end of every password box** shows and hides what was typed (`PasswordInput` on the web,
  `PasswordField` on the phone). It always starts hidden.
- **It hides by itself** when the tab or the app is left, and on the web the moment the form is sent, so the browser
  doesn't take it for ordinary text to remember. While shown, spelling checks, corrections and capitals are off (some
  browsers check spelling online), and Android is told it is a visible password, so its keyboard doesn't learn it.
- **An account's own password is cleared after a time without use**: sign-in, sign-up, reset, confirming it's you, and
  changing it. A note says so. Any key, pointer or touch on the web page counts as use; on the phone, a change on the
  form or the eye does. Time with the computer asleep or in another app counts as time without use.
- **The time is a setting**, `clearMinutes` in the password policy (ADR-0043): 2 minutes by default, 1 to 30, set on the
  admin console's Security tab and stored as `password_clear_minutes`. Both apps already read that policy before anyone
  signs in; they use the default when it can't be read.
- **A refused password stays on the phone's form**, so it can be looked at and put right, until it is cleared. An
  accepted one is dropped at once.

## Consequences

- Backup and storage passwords have the eye but are never cleared. Blank means "no password" for a backup and "keep the
  saved one" for storage, so clearing one quietly would change what gets saved.
- API keys and the Family Document Vault's secret stay hidden: they are pasted, not typed.
- On the web a refused sign-in still comes back as a new page with an empty password: Kratos never returns it.
- On iOS, typing in a box that was just hidden again starts it over. That is how iOS secure fields work.
- Someone who takes longer than the limit to finish a form types the password again.

## Alternatives considered

- **A fixed time in the code:** limits are settings here.
- **Signing-in pages that reload when idle:** loses the email as well, and does nothing on the phone.
- **Showing the password only while the eye is held:** harder to use with a screen reader or one hand.
