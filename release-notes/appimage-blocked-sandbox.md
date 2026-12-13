---
category: fix
platforms: [linux]
---

The AppImage now starts on Ubuntu 24.04 and later, and on other systems that block the user namespaces Chromium's sandbox needs. It runs without the sandbox there; the .deb package keeps it.
