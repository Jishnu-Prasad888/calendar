# Privacy Policy

_Last updated: December 11, 2026_

Clay Calendar ("the app") is an open-source desktop client for Google Calendar and Google Tasks. It runs entirely on your own computer. This policy explains what data the app accesses and what it does with it.

## Summary

- The app has no servers. Your data goes only between your computer and Google.
- The developer never receives, sees or stores your data.
- Nothing is sold, shared, or used for advertising or analytics.

## Data the app accesses

When you sign in with a Google account, the app asks for these permissions:

| Permission | What the app uses it for |
|---|---|
| `openid`, `email`, `profile` | Showing which account is signed in (name, email and profile picture). |
| `https://www.googleapis.com/auth/calendar` | Reading, creating, editing and deleting your calendars and events, and replying to invitations. |
| `https://www.googleapis.com/auth/tasks` | Reading, creating, editing and completing your Google Tasks. |

The app uses this data only for the features you see in the app.

## Where your data is stored

- **Calendar events, tasks and settings** are cached in a local SQLite database in your user data folder, so the app works offline and starts quickly.
- **Sign-in tokens and the OAuth client secret** are stored in your operating system's keyring (for example GNOME Keyring, KWallet, macOS Keychain or Windows Credential Manager). They are never exposed to the app's web view.
- **Notes** created in the app are stored only in the local database and are never uploaded anywhere.

All of this stays on your computer. Uninstalling the app and deleting its data folder removes it.

## Sharing

The app does not send your data to the developer or to any third party. The only network requests it makes are to Google's APIs, and to image URLs you choose yourself, such as a background image.

## Google API Services User Data Policy

Clay Calendar's use and transfer of information received from Google APIs adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.

In particular:

- Google user data is used only to provide the app's calendar, tasks and account features.
- It is not transferred to anyone, except as needed to provide those features, to comply with the law, or as part of a merger or acquisition with notice to users.
- It is not used for advertising.
- No human reads it, unless you give explicit permission (for example when you share a bug report), it is needed for security, or the law requires it.

## Revoking access

You can sign out of an account in the app's Settings at any time. You can also revoke the app's access from your Google Account at [myaccount.google.com/permissions](https://myaccount.google.com/permissions).

## Children

The app is not directed at children under 13.

## Changes

If this policy changes, the updated version is published in this repository with a new date.

## Contact

Questions about this policy can be raised by opening an issue at [github.com/Jishnu-Prasad888/calendar/issues](https://github.com/Jishnu-Prasad888/calendar/issues).
